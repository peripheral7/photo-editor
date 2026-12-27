// resolveParams · applyPatch
import { describe, expect, it } from 'vitest'
import { buildCurveLut, isIdentityCurveSet } from '../../src/core/color'
import { SLIDERS, defaultParams } from '../../src/core/defaults'
import type { CurveSet, EditParams, ResolvedParams, TonePatch } from '../../src/core/types'
import { LOOKS, applyPatch, getLook, resolveParams } from '../../src/looks'

const SRGB = { linearSource: false }
const RAW = { linearSource: true }

const withLook = (id: string | null, strength = 100, edit?: (p: EditParams) => void): EditParams => {
  const p = defaultParams()
  p.look = { id, strength }
  edit?.(p)
  return p
}

function deepFreeze<T>(o: T): T {
  if (o !== null && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o)
    for (const v of Object.values(o as Record<string, unknown>)) deepFreeze(v)
  }
  return o
}

// 엔진이 받는 값이 모두 범위 안인지
function expectInRange(r: ResolvedParams, tag: string): void {
  const flat = r as unknown as Record<string, Record<string, number>>
  for (const [path, spec] of Object.entries(SLIDERS)) {
    const [sec, key, more] = path.split('.')
    if (more !== undefined || key === '*' || !['wb', 'light', 'presence', 'grading', 'detail', 'effects'].includes(sec)) continue
    const v = flat[sec][key]
    expect(Number.isFinite(v), `${tag} ${path}`).toBe(true)
    expect(v, `${tag} ${path}`).toBeGreaterThanOrEqual(spec.min)
    expect(v, `${tag} ${path}`).toBeLessThanOrEqual(spec.max)
  }
  for (const a of [r.hsl.hue, r.hsl.sat, r.hsl.lum, r.mono.mix]) {
    expect(a.length, tag).toBe(8)
    for (const v of a) {
      expect(v, tag).toBeGreaterThanOrEqual(-100)
      expect(v, tag).toBeLessThanOrEqual(100)
    }
  }
  for (const key of ['shadows', 'midtones', 'highlights', 'global'] as const) {
    const w = r.grading[key]
    expect(w.h, `${tag} ${key}.h`).toBeGreaterThanOrEqual(0)
    expect(w.h, `${tag} ${key}.h`).toBeLessThan(360)
    expect(w.s, `${tag} ${key}.s`).toBeGreaterThanOrEqual(0)
    expect(w.s, `${tag} ${key}.s`).toBeLessThanOrEqual(100)
    expect(Math.abs(w.l), `${tag} ${key}.l`).toBeLessThanOrEqual(100)
  }
  expect(r.monoAmount, tag).toBeGreaterThanOrEqual(0)
  expect(r.monoAmount, tag).toBeLessThanOrEqual(1)
  expect(r.lutStrength, tag).toBeGreaterThanOrEqual(0)
  expect(r.lutStrength, tag).toBeLessThanOrEqual(1)
  for (const set of r.curves) expectCurveOk(set, tag)
  const lut = buildCurveLut(r.curves, 256)
  for (const v of lut) expect(Number.isFinite(v), tag).toBe(true)
}

function expectCurveOk(set: CurveSet, tag: string): void {
  for (const ch of ['rgb', 'r', 'g', 'b'] as const) {
    const pts = set[ch]
    expect(pts.length, tag).toBeGreaterThanOrEqual(2)
    expect(pts[0][0], tag).toBe(0)
    expect(pts[pts.length - 1][0], tag).toBe(1)
    for (let i = 0; i < pts.length; i++) {
      expect(pts[i][1], tag).toBeGreaterThanOrEqual(0)
      expect(pts[i][1], tag).toBeLessThanOrEqual(1)
      if (i > 0) expect(pts[i][1], `${tag} ${ch} 뒤집힘`).toBeGreaterThanOrEqual(pts[i - 1][1])
    }
  }
}

describe('resolveParams — 필터 없음', () => {
  it('기본 톤 auto 를 푼다', () => {
    const p = defaultParams()
    expect(resolveParams(p, SRGB).base).toBe('none')
    expect(resolveParams(p, RAW).base).toBe('standard')
    p.profile.base = 'standard'
    expect(resolveParams(p, SRGB).base).toBe('standard')
    p.profile.base = 'none'
    expect(resolveParams(p, RAW).base).toBe('none')
  })

  it('편집값을 그대로 넘긴다(구역 객체도 그대로)', () => {
    const p = defaultParams()
    p.light.exposure = 0.7
    const r = resolveParams(p, SRGB)
    expect(r.light).toBe(p.light)
    expect(r.wb).toBe(p.wb)
    expect(r.effects).toBe(p.effects)
    expect(r.geometry).toBe(p.geometry)
    expect(r.masks).toBe(p.masks)
    expect(r.curves).toEqual([p.curve])
    expect(r.curves[0]).toBe(p.curve)
    expect(r.monoAmount).toBe(0)
    expect(r.lutStrength).toBe(0)
    expect(r).not.toHaveProperty('look')
    expect(r).not.toHaveProperty('curve')
    expect(r).not.toHaveProperty('profile')
  })

  it('사용자 흑백 · LUT 세기', () => {
    const p = defaultParams()
    p.mono.on = true
    p.lut = { id: 'lut-x', strength: 60 }
    const r = resolveParams(p, SRGB)
    expect(r.monoAmount).toBe(1)
    expect(r.lutStrength).toBeCloseTo(0.6, 10)
    p.lut = { id: null, strength: 60 }
    expect(resolveParams(p, SRGB).lutStrength).toBe(0)
    p.lut = { id: 'lut-x', strength: 400 }
    expect(resolveParams(p, SRGB).lutStrength).toBe(1)
  })

  it('없는 필터 id 는 필터 없음과 같다', () => {
    expect(resolveParams(withLook('사라진-필터'), SRGB)).toEqual(resolveParams(withLook(null), SRGB))
  })
})

describe('resolveParams — 필터 섞기', () => {
  it('세기 0 = 필터 없음(모든 필터)', () => {
    const none = resolveParams(withLook(null), SRGB)
    for (const l of LOOKS) expect(resolveParams(withLook(l.id, 0), SRGB), l.id).toEqual(none)
  })

  it('세기 0 은 사용자 값이 있어도 그대로', () => {
    const edit = (p: EditParams): void => {
      p.light.contrast = 33
      p.grading.shadows = { h: 200, s: 40, l: -5 }
      p.hsl.sat[3] = -20
      p.curve.rgb = [
        [0, 0.05],
        [1, 0.9],
      ]
    }
    for (const l of LOOKS) expect(resolveParams(withLook(l.id, 0, edit), SRGB), l.id).toEqual(resolveParams(withLook(null, 100, edit), SRGB))
  })

  it('세기 100 은 필터 값을 그대로 더한다', () => {
    const r = resolveParams(withLook('basic-vivid'), SRGB)
    const patch = getLook('basic-vivid')!.patch
    expect(r.light.contrast).toBe(patch.light!.contrast)
    expect(r.presence.vibrance).toBe(patch.presence!.vibrance)
    expect(r.light.exposure).toBe(0)
    const u = resolveParams(
      withLook('basic-vivid', 100, (p) => {
        p.light.contrast = 10
        p.presence.vibrance = -50
      }),
      SRGB,
    )
    expect(u.light.contrast).toBe(10 + patch.light!.contrast!)
    expect(u.presence.vibrance).toBe(-50 + patch.presence!.vibrance!)
  })

  it('세기만큼 비례한다(50 · 150)', () => {
    const patch = getLook('basic-warm')!.patch
    expect(resolveParams(withLook('basic-warm', 50), SRGB).wb.temp).toBeCloseTo(patch.wb!.temp! * 0.5, 10)
    expect(resolveParams(withLook('basic-warm', 150), SRGB).wb.temp).toBeCloseTo(patch.wb!.temp! * 1.5, 10)
    // 150 을 넘는 세기는 150 으로
    expect(resolveParams(withLook('basic-warm', 900), SRGB)).toEqual(resolveParams(withLook('basic-warm', 150), SRGB))
    expect(resolveParams(withLook('basic-warm', -20), SRGB)).toEqual(resolveParams(withLook(null), SRGB))
  })

  it('더한 뒤 슬라이더 범위로 자른다', () => {
    const r = resolveParams(
      withLook('cine-bleach', 150, (p) => {
        p.light.contrast = 95
        p.presence.saturation = -90
        p.effects.grain = 95
      }),
      SRGB,
    )
    expect(r.light.contrast).toBe(100)
    expect(r.presence.saturation).toBe(-100)
    expect(r.effects.grain).toBe(100)
  })

  it('모든 필터 × 세기 150 × 극단 사용자 값이 범위 안', () => {
    const extremes: ((p: EditParams) => void)[] = [
      () => {},
      (p) => {
        for (const [path, spec] of Object.entries(SLIDERS)) {
          const [sec, key, more] = path.split('.')
          if (more === undefined && key !== '*' && ['wb', 'light', 'presence', 'grading', 'detail', 'effects'].includes(sec)) (p as unknown as Record<string, Record<string, number>>)[sec][key] = spec.max
        }
        p.hsl = { hue: Array(8).fill(100), sat: Array(8).fill(100), lum: Array(8).fill(100) }
        p.mono.mix = Array(8).fill(100)
        for (const k of ['shadows', 'midtones', 'highlights', 'global'] as const) p.grading[k] = { h: 40, s: 100, l: 100 }
      },
      (p) => {
        for (const [path, spec] of Object.entries(SLIDERS)) {
          const [sec, key, more] = path.split('.')
          if (more === undefined && key !== '*' && ['wb', 'light', 'presence', 'grading', 'detail', 'effects'].includes(sec)) (p as unknown as Record<string, Record<string, number>>)[sec][key] = spec.min
        }
        p.hsl = { hue: Array(8).fill(-100), sat: Array(8).fill(-100), lum: Array(8).fill(-100) }
        p.mono.mix = Array(8).fill(-100)
        for (const k of ['shadows', 'midtones', 'highlights', 'global'] as const) p.grading[k] = { h: 220, s: 100, l: -100 }
      },
    ]
    for (const l of LOOKS)
      for (const s of [1, 50, 100, 150])
        extremes.forEach((edit, i) => {
          expectInRange(resolveParams(withLook(l.id, s, edit), SRGB), `${l.id}@${s}#${i}`)
        })
  })

  it('색상 8칸 · 흑백 믹서는 칸마다 더한다', () => {
    const patch = getLook('bw-red')!.patch
    const r = resolveParams(
      withLook('bw-red', 100, (p) => {
        p.mono.mix[5] = -70
        p.mono.mix[0] = 10
      }),
      SRGB,
    )
    expect(r.mono.mix[0]).toBe(10 + patch.mono!.mix![0])
    expect(r.mono.mix[5]).toBe(-100)
    expect(r.mono.mix[3]).toBe(patch.mono!.mix![3])
    const t = resolveParams(
      withLook('cine-tealorange', 50, (p) => {
        p.hsl.sat[3] = 30
      }),
      SRGB,
    )
    const hp = getLook('cine-tealorange')!.patch.hsl!
    expect(t.hsl.sat[3]).toBeCloseTo(30 + hp.sat![3] * 0.5, 10)
    expect(t.hsl.hue[3]).toBeCloseTo(hp.hue![3] * 0.5, 10)
  })

  it('색 보정 바퀴는 색 벡터로 더한다', () => {
    const look = getLook('basic-warm')!
    const hi = look.patch.grading!.highlights!
    // 같은 색상이면 채도가 더해진다
    const same = resolveParams(
      withLook(look.id, 100, (p) => {
        p.grading.highlights = { h: hi.h!, s: 20, l: 3 }
      }),
      SRGB,
    )
    expect(same.grading.highlights.h).toBeCloseTo(hi.h!, 6)
    expect(same.grading.highlights.s).toBeCloseTo(20 + hi.s!, 6)
    expect(same.grading.highlights.l).toBe(3)
    // 반대 색상 · 같은 채도면 지워진다
    const opp = resolveParams(
      withLook(look.id, 100, (p) => {
        p.grading.highlights = { h: (hi.h! + 180) % 360, s: hi.s!, l: 0 }
      }),
      SRGB,
    )
    expect(opp.grading.highlights.s).toBeCloseTo(0, 6)
    // 직각이면 빗변
    const perp = resolveParams(
      withLook(look.id, 100, (p) => {
        p.grading.highlights = { h: (hi.h! + 90) % 360, s: hi.s!, l: 0 }
      }),
      SRGB,
    )
    expect(perp.grading.highlights.s).toBeCloseTo(hi.s! * Math.SQRT2, 6)
    expect(perp.grading.highlights.h).toBeCloseTo(hi.h! + 45, 6)
    // 필터가 안 건드린 바퀴는 사용자 값 그대로
    expect(same.grading.global).toEqual({ h: 0, s: 0, l: 0 })
    // 세기 반이면 채도 반
    expect(resolveParams(withLook(look.id, 50), SRGB).grading.highlights.s).toBeCloseTo(hi.s! / 2, 6)
  })

  it('보일 값으로 적은 그레인 크기 · 비네팅 모양은 기본값에서 옮겨 간다', () => {
    const r = resolveParams(withLook('bw-grain'), SRGB)
    expect(r.effects.grain).toBe(42)
    expect(r.effects.grainSize).toBe(38)
    expect(r.effects.grainRough).toBe(65)
    const half = resolveParams(withLook('bw-grain', 50), SRGB)
    expect(half.effects.grain).toBe(21)
    expect(half.effects.grainSize).toBeCloseTo(31.5, 10)
    const v = resolveParams(withLook('cine-noir'), SRGB)
    expect(v.effects.vignette).toBe(-32)
    expect(v.effects.vignetteMid).toBe(40)
    expect(v.effects.vignetteFeather).toBe(60)
    const b = resolveParams(withLook('cine-blockbuster'), SRGB)
    expect(b.grading.blending).toBe(70)
  })

  it('곡선: [사용자 곡선, 필터 곡선], 세기만큼 항등과 섞는다', () => {
    const look = getLook('film-cross')!
    const p = withLook(look.id)
    const r = resolveParams(p, SRGB)
    expect(r.curves.length).toBe(2)
    expect(r.curves[0]).toBe(p.curve)
    expect(r.curves[1].b).toEqual(look.patch.curve!.b)
    expect(r.curves[1].rgb).toEqual([
      [0, 0],
      [1, 1],
    ])
    const half = resolveParams(withLook(look.id, 50), SRGB).curves[1]
    look.patch.curve!.b!.forEach(([x, y], i) => {
      expect(half.b[i][0]).toBe(x)
      expect(half.b[i][1]).toBeCloseTo(x + (y - x) * 0.5, 10)
    })
    // 표로 만들어도 중간
    const full = buildCurveLut([r.curves[1]], 256)
    const mid = buildCurveLut([half], 256)
    for (let i = 0; i < 256; i++) {
      const id = i / 255
      expect(mid[512 + i]).toBeCloseTo((id + full[512 + i]) / 2, 2)
    }
    // 곡선이 없는 필터는 사용자 곡선만
    expect(resolveParams(withLook('basic-vivid'), SRGB).curves.length).toBe(1)
    // 아주 약한 세기는 거의 항등
    const faint = resolveParams(withLook(look.id, 1), SRGB).curves[1]
    const lut = buildCurveLut([faint], 256)
    for (let i = 0; i < 256; i++) expect(Math.abs(lut[512 + i] - i / 255)).toBeLessThan(0.003)
    expect(isIdentityCurveSet(resolveParams(withLook(null), SRGB).curves[0])).toBe(true)
  })

  it('곡선: 같은 입력이면 같은 객체를 돌려준다', () => {
    const p = withLook('film-apricot', 80)
    const a = resolveParams(p, SRGB)
    const b = resolveParams(p, SRGB)
    expect(b.curves).toBe(a.curves)
    expect(b.curves[1]).toBe(a.curves[1])
    const q = withLook('film-apricot', 100)
    expect(resolveParams(q, SRGB).curves[1]).toBe(resolveParams(withLook('film-apricot', 100), SRGB).curves[1])
  })

  it('흑백 필터: monoAmount = min(1, 세기/100), 사용자가 흑백이면 1', () => {
    expect(resolveParams(withLook('bw-neutral', 40), SRGB).monoAmount).toBeCloseTo(0.4, 10)
    expect(resolveParams(withLook('bw-neutral', 100), SRGB).monoAmount).toBe(1)
    expect(resolveParams(withLook('bw-neutral', 150), SRGB).monoAmount).toBe(1)
    expect(resolveParams(withLook('bw-neutral', 40), SRGB).mono.on).toBe(true)
    expect(
      resolveParams(
        withLook('bw-neutral', 40, (p) => {
          p.mono.on = true
        }),
        SRGB,
      ).monoAmount,
    ).toBe(1)
    expect(
      resolveParams(
        withLook('film-slide', 100, (p) => {
          p.mono.on = true
        }),
        SRGB,
      ).monoAmount,
    ).toBe(1)
    expect(resolveParams(withLook('film-slide'), SRGB).monoAmount).toBe(0)
    expect(resolveParams(withLook('film-slide'), SRGB).mono.on).toBe(false)
    for (const l of LOOKS) expect(resolveParams(withLook(l.id), SRGB).monoAmount, l.id).toBe(l.group === 'mono' ? 1 : 0)
  })

  it('필터와 함께여도 기본 톤 · LUT · 기하 · 부분 보정은 그대로', () => {
    const p = withLook('mood-forest', 100, (q) => {
      q.lut = { id: 'lut-a', strength: 30 }
      q.geometry.rotate90 = 1
    })
    const r = resolveParams(p, RAW)
    expect(r.base).toBe('standard')
    expect(r.lutStrength).toBeCloseTo(0.3, 10)
    expect(r.geometry).toBe(p.geometry)
    expect(r.masks).toBe(p.masks)
    expect(r.lut).toBe(p.lut)
  })

  it('입력을 바꾸지 않고, 같은 입력이면 같은 결과', () => {
    for (const l of LOOKS) {
      const p = deepFreeze(withLook(l.id, 120, (q) => {
        q.light.contrast = 12
        q.grading.shadows = { h: 100, s: 10, l: 0 }
      }))
      const a = resolveParams(p, SRGB)
      const b = resolveParams(p, SRGB)
      expect(b, l.id).toEqual(a)
    }
    // 필터 자료도 그대로
    const before = JSON.stringify(LOOKS)
    for (const l of LOOKS) resolveParams(withLook(l.id, 150), SRGB)
    expect(JSON.stringify(LOOKS)).toBe(before)
  })

  it('가볍다 — 2만 번에 0.5초 안쪽', () => {
    const ps = LOOKS.map((l) => withLook(l.id, 73))
    for (let i = 0; i < 2000; i++) resolveParams(ps[i % ps.length], SRGB)
    const t0 = performance.now()
    const N = 20000
    for (let i = 0; i < N; i++) resolveParams(ps[i % ps.length], SRGB)
    const ms = performance.now() - t0
    console.log(`resolveParams ${((ms / N) * 1000).toFixed(2)}µs/회`)
    expect(ms).toBeLessThan(500)
  })
})

describe('applyPatch', () => {
  it('patch 에 있는 키만 바꾸고 나머지는 그대로, 새 객체', () => {
    const p = deepFreeze(
      withLook('film-golden', 80, (q) => {
        q.light.contrast = 20
        q.presence.clarity = 5
        q.geometry.straighten = 3
      }),
    )
    const patch: TonePatch = { light: { exposure: 0.4, shadows: 25 }, wb: { temp: -10 } }
    const out = applyPatch(p, patch)
    expect(out).not.toBe(p)
    expect(out.light).toEqual({ ...p.light, exposure: 0.4, shadows: 25 })
    expect(out.light.contrast).toBe(20)
    expect(out.wb).toEqual({ temp: -10, tint: 0 })
    // 안 건드린 구역은 같은 객체
    expect(out.presence).toBe(p.presence)
    expect(out.geometry).toBe(p.geometry)
    expect(out.look).toBe(p.look)
    expect(out.curve).toBe(p.curve)
    expect(out.masks).toBe(p.masks)
    // 원본은 그대로
    expect(p.light.exposure).toBe(0)
  })

  it('더하기가 아니라 바꿔 넣기', () => {
    const p = defaultParams()
    p.light.exposure = 1
    expect(applyPatch(p, { light: { exposure: 0.3 } }).light.exposure).toBe(0.3)
    expect(applyPatch(p, { light: { exposure: 0 } }).light.exposure).toBe(0)
  })

  it('빈 patch 는 값이 같은 새 객체', () => {
    const p = defaultParams()
    const out = applyPatch(p, {})
    expect(out).not.toBe(p)
    expect(out).toEqual(p)
  })

  it('8칸 배열 · 바퀴 · 곡선 · 흑백', () => {
    const p = defaultParams()
    p.hsl.sat = [1, 2, 3, 4, 5, 6, 7, 8]
    p.grading.shadows = { h: 200, s: 15, l: 2 }
    const out = applyPatch(p, {
      hsl: { sat: [0, 10, 0, -20, 0, 0, 0, 0] },
      grading: { shadows: { s: 30 }, balance: 20 },
      mono: { on: true },
      curve: {
        rgb: [
          [0, 0],
          [0.5, 0.6],
          [1, 1],
        ],
      },
    })
    expect(out.hsl.sat).toEqual([0, 10, 0, -20, 0, 0, 0, 0])
    expect(out.hsl.hue).toBe(p.hsl.hue)
    expect(out.grading.shadows).toEqual({ h: 200, s: 30, l: 2 })
    expect(out.grading.balance).toBe(20)
    expect(out.grading.blending).toBe(50)
    expect(out.grading.midtones).toBe(p.grading.midtones)
    expect(out.mono.on).toBe(true)
    expect(out.mono.mix).toBe(p.mono.mix)
    expect(out.curve.rgb).toEqual([
      [0, 0],
      [0.5, 0.6],
      [1, 1],
    ])
    expect(out.curve.r).toBe(p.curve.r)
    expect(p.hsl.sat).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })

  it('범위로 자르고, 숫자가 아닌 값 · 모르는 키 · 다른 구역은 버린다', () => {
    const p = defaultParams()
    p.light.contrast = 7
    const bad = {
      light: { exposure: 9, contrast: Number.NaN, 없는키: 5, shadows: '30' },
      presence: { vibrance: -400 },
      grading: { highlights: { h: 400, s: 180, l: -300 }, blending: 500 },
      hsl: { hue: [300, null, 5] },
      effects: { grain: -5 },
      geometry: { straighten: 30 },
      look: { id: 'x', strength: 1 },
      masks: [{}],
      curve: { rgb: [[0, 0]], g: 'x' },
    } as unknown as TonePatch
    const out = applyPatch(p, bad)
    expect(out.light.exposure).toBe(5)
    expect(out.light.contrast).toBe(7)
    expect(out.light.shadows).toBe(0)
    expect(out.light).not.toHaveProperty('없는키')
    expect(out.presence.vibrance).toBe(-100)
    expect(out.grading.highlights).toEqual({ h: 40, s: 100, l: -100 })
    expect(out.grading.blending).toBe(100)
    expect(out.hsl.hue).toEqual([100, 0, 5, 0, 0, 0, 0, 0])
    expect(out.effects.grain).toBe(0)
    expect(out.geometry).toBe(p.geometry)
    expect(out.look).toBe(p.look)
    expect(out.masks).toBe(p.masks)
    expect(out.curve.rgb).toBe(p.curve.rgb)
    expect(out.curve.g).toBe(p.curve.g)
  })

  it('자동조정 값을 넣은 뒤에도 필터가 그 위에 더해진다', () => {
    const p = withLook('basic-vivid')
    const out = applyPatch(p, { light: { contrast: 10 } })
    expect(resolveParams(out, { linearSource: false }).light.contrast).toBe(10 + getLook('basic-vivid')!.patch.light!.contrast!)
  })
})
