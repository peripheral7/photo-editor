import { beforeAll, describe, expect, it } from 'vitest'
import sceneUrl from '../assets/scene.png?inline'
import { analyze, AUTO_CONCEPTS, AUTO_SECTIONS, autoAdjust, autoTone, autoWb, MODEL, predict, suggestConcept } from '../../src/auto'
import type { Stats } from '../../src/auto'
import { CONCEPT_SPECS } from '../../src/auto/concepts'
import { SCENE, TONE } from '../../src/auto/constants'
import { baseCurve, wbGains } from '../../src/core/color'
import { defaultParams, SLIDERS } from '../../src/core/defaults'
import { applyPatch } from '../../src/looks'
import type { AnalysisImage, EditParams, TonePart, TonePatch } from '../../src/core/types'
import { readPng } from './png'
import * as S from './synth'

type Full = Required<TonePatch> & { light: EditParams['light']; wb: EditParams['wb']; presence: EditParams['presence']; detail: EditParams['detail']; effects: EditParams['effects'] }

const run = (img: AnalysisImage, concept = 'balanced', opts: Parameters<typeof analyze>[1] = {}, strength?: number): { st: Stats; p: Full } => {
  const st = analyze(img, opts) as Stats
  return { st, p: autoAdjust(st, concept, { strength }) as Full }
}

// 색 치우침 크기: 무채색 자리의 (ln R/G, ln B/G)
const castOf = (rgb: [number, number, number]): number => Math.hypot(Math.log(rgb[0] / rgb[1]), Math.log(rgb[2] / rgb[1]))
const warmOf = (rgb: [number, number, number]): number => Math.log(rgb[0] / rgb[2])
const afterWb = (img: AnalysisImage, p: TonePatch): [number, number, number] => S.neutralPatch(S.applyLinear(img, p.wb?.temp ?? 0, p.wb?.tint ?? 0, 0))

const good = S.goodScene()
const TONE_DUSK = { EV: SCENE.DUSK_EV, EV_MAX: TONE.DUSK_EV_MAX, MID_GAIN: TONE.DUSK_MID_GAIN, ENDPOINT_LIMIT: TONE.DUSK_ENDPOINT_LIMIT }
const RAW = { linearSource: true, whiteLevel: 4 }
// 촬영값: 맑은 낮(EV100 15) · 저녁(EV100 약 3)
const DAY = { meta: { iso: 100, shutter: 1 / 500, aperture: 8 } as never }
const EVENING = { meta: { iso: 3200, shutter: 1 / 60, aperture: 2.8 } as never }
let png: AnalysisImage

beforeAll(async () => {
  png = await readPng(sceneUrl, 256)
})

const scenes = (): [string, AnalysisImage, Parameters<typeof analyze>[1]][] => [
  ['좋은 사진', good, {}],
  ['어둡게', S.exposed(good, -2), {}],
  ['밝게', S.exposed(good, 1.3), {}],
  ['푸르게', S.tinted(good, -40), {}],
  ['누렇게', S.tinted(good, 40), {}],
  ['대비 낮게', S.flattened(good), {}],
  ['안개', S.hazed(good), {}],
  ['야경', S.nightScene(), { meta: { iso: 6400 } as never }],
  ['저녁', S.duskScene(), EVENING],
  ['인물', S.portraitScene(), {}],
  ['역광', S.backlitScene(), {}],
  ['눈밭', S.snowScene(), {}],
  ['문서', S.documentScene(), {}],
  ['RAW', S.rawScene(-1.5), RAW],
  ['scene.png', png, {}],
]

// 자동이 내는 것은 숫자 값뿐(색 알갱이 같은 켬/끔은 사용자 몫)
const nums = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'number')) as T

// ───────── 규격 ─────────

function checkRange(p: TonePatch, label: string): void {
  const d = defaultParams()
  for (const sec of ['wb', 'light', 'presence', 'detail', 'effects'] as const) {
    const got = p[sec] as Record<string, number>
    expect(Object.keys(got).sort(), `${label} ${sec} 키`).toEqual(Object.keys(nums(d[sec])).sort())
    for (const [k, v] of Object.entries(got)) {
      const s = SLIDERS[`${sec}.${k}`]
      expect(Number.isFinite(v), `${label} ${sec}.${k}`).toBe(true)
      expect(v, `${label} ${sec}.${k} 아래`).toBeGreaterThanOrEqual(s.min)
      expect(v, `${label} ${sec}.${k} 위`).toBeLessThanOrEqual(s.max)
    }
  }
  for (const key of ['hue', 'sat', 'lum'] as const) {
    expect(p.hsl![key]!.length).toBe(8)
    for (const v of p.hsl![key]!) expect(Math.abs(v), `${label} hsl.${key}`).toBeLessThanOrEqual(100)
  }
  expect(p.mono!.mix!.length).toBe(8)
  for (const v of p.mono!.mix!) expect(Math.abs(v)).toBeLessThanOrEqual(100)
  for (const w of ['shadows', 'midtones', 'highlights', 'global'] as const) {
    const g = p.grading![w]!
    expect(g.h! >= 0 && g.h! < 360 && g.s! >= 0 && g.s! <= 100 && Math.abs(g.l!) <= 100, `${label} grading.${w}`).toBe(true)
  }
  expect(p.grading!.blending! >= 0 && p.grading!.blending! <= 100).toBe(true)
  for (const ch of ['rgb', 'r', 'g', 'b'] as const) {
    const pts = p.curve![ch]!
    expect(pts.length).toBeGreaterThanOrEqual(2)
    for (let i = 0; i < pts.length; i++) {
      expect(pts[i][0] >= 0 && pts[i][0] <= 1 && pts[i][1] >= 0 && pts[i][1] <= 1).toBe(true)
      if (i) expect(pts[i][0]).toBeGreaterThan(pts[i - 1][0])
    }
  }
}

describe('규격', () => {
  it('컨셉 10개 이상 · 이름과 해요체 설명', () => {
    expect(AUTO_CONCEPTS.length).toBeGreaterThanOrEqual(10)
    expect(new Set(AUTO_CONCEPTS.map((c) => c.id)).size).toBe(AUTO_CONCEPTS.length)
    for (const id of ['balanced', 'vivid', 'soft', 'portrait', 'landscape', 'food', 'night', 'film', 'dramatic', 'mono', 'clean']) expect(AUTO_CONCEPTS.some((c) => c.id === id), id).toBe(true)
    for (const c of AUTO_CONCEPTS) {
      expect(c.name.ko.length > 0 && c.name.en.length > 0).toBe(true)
      expect(c.desc.ko.endsWith('요'), c.desc.ko).toBe(true)
      expect(c.desc.ko.length).toBeLessThanOrEqual(22)
      expect(c.desc.en.length).toBeGreaterThan(0)
    }
  })

  it('모든 장면 × 컨셉 × 세기: 구역이 다 차 있고 SLIDERS 범위 안', () => {
    for (const [name, img, opts] of scenes()) {
      const st = analyze(img, opts)
      for (const c of AUTO_CONCEPTS)
        for (const strength of [100, 150, 37]) {
          const p = autoAdjust(st, c.id, { strength })
          expect(Object.keys(p).sort()).toEqual([...AUTO_SECTIONS].sort())
          checkRange(p, `${name}/${c.id}/${strength}`)
        }
    }
  }, 30000)

  it('세기 0 = 기본값, 50 = 절반', () => {
    const d = defaultParams()
    const want: TonePart = { wb: d.wb, light: d.light, presence: d.presence, curve: d.curve, hsl: d.hsl, grading: d.grading, mono: d.mono, detail: d.detail, effects: nums(d.effects) }
    const st = analyze(S.exposed(good, -2))
    for (const c of AUTO_CONCEPTS) expect(autoAdjust(st, c.id, { strength: 0 }), c.id).toEqual(want)
    const full = autoAdjust(st, 'vivid') as Full
    const half = autoAdjust(st, 'vivid', { strength: 50 }) as Full
    expect(half.light.exposure).toBeCloseTo(full.light.exposure / 2, 1)
    expect(Math.abs(half.presence.vibrance - full.presence.vibrance / 2)).toBeLessThanOrEqual(1)
    const more = autoAdjust(st, 'vivid', { strength: 150 }) as Full
    expect(more.light.exposure).toBeGreaterThan(full.light.exposure)
  })

  it('색 알갱이는 사용자 몫: 자동이 내지 않아 덮이지 않는다', () => {
    const st = analyze(good)
    for (const c of AUTO_CONCEPTS) expect('grainColor' in (autoAdjust(st, c.id).effects ?? {}), c.id).toBe(false)
    const user = defaultParams()
    user.effects.grainColor = true
    const next = applyPatch(user, autoAdjust(st, 'film'))
    expect(next.effects.grainColor).toBe(true)
    expect(next.effects.grain).toBeGreaterThan(0)
  })

  it('autoTone 은 light 만, autoWb 는 wb 만', () => {
    const st = analyze(S.tinted(S.exposed(good, -1), -40))
    const t = autoTone(st)
    expect(Object.keys(t)).toEqual(['light'])
    expect(t.light).toEqual((autoAdjust(st, 'balanced') as Full).light)
    const w = autoWb(st)
    expect(Object.keys(w)).toEqual(['wb'])
    expect(Object.keys(w.wb!).sort()).toEqual(['temp', 'tint'])
  })

  it('같은 입력 → 같은 결과(고쳐 쓰지 않는다)', () => {
    const st = analyze(S.exposed(good, -1))
    const a = autoAdjust(st, 'film') as Full
    a.light.exposure = 99
    a.curve.rgb![0][1] = 0.9
    const b = autoAdjust(st, 'film') as Full
    expect(b.light.exposure).not.toBe(99)
    expect(b.curve.rgb![0][1]).not.toBe(0.9)
    expect(autoAdjust(analyze(S.exposed(good, -1)), 'film')).toEqual(b)
  })

  it('모르는 컨셉은 균형으로', () => {
    const st = analyze(good)
    expect(autoAdjust(st, '없는 것')).toEqual(autoAdjust(st, 'balanced'))
  })

  it('깨진 입력에도 죽지 않고 기본값', () => {
    const d = defaultParams()
    const bad: AnalysisImage[] = [
      { width: 0, height: 0, data: new Float32Array(0) },
      { width: 4, height: 4, data: new Float32Array(3) },
      { width: 8, height: 8, data: new Float32Array(8 * 8 * 3).fill(NaN) },
      { width: 8, height: 8, data: new Float32Array(8 * 8 * 3) },
      { width: 8, height: 8, data: new Float32Array(8 * 8 * 3).fill(1) },
      { width: 1, height: 1, data: new Float32Array([0.2, 0.3, 0.4]) },
    ]
    for (const img of bad) {
      const st = analyze(img)
      for (const c of AUTO_CONCEPTS) checkRange(autoAdjust(st, c.id), `깨진/${c.id}`)
      expect(Number.isFinite(autoWb(st).wb!.temp!)).toBe(true)
      expect(Number.isFinite(autoTone(st).light!.exposure!)).toBe(true)
    }
    expect((autoAdjust({}, 'balanced') as Full).light).toEqual(d.light)
    expect(autoWb({ v: 1 }).wb).toEqual({ temp: 0, tint: 0 })
    expect(autoTone({}).light).toEqual(d.light)
    expect(predict({})).toBeNull()
    expect(suggestConcept({})).toBe('balanced')
  })

  it('컨셉 표: 숫자가 슬라이더 범위 안의 「더하기」', () => {
    for (const c of CONCEPT_SPECS) {
      for (const v of [c.tone.contrast, c.tone.highlights, c.tone.shadows, c.tone.whites, c.tone.blacks, ...Object.values(c.presence)]) expect(Math.abs(v), c.id).toBeLessThanOrEqual(40)
      expect(Math.abs(c.tone.midShift)).toBeLessThanOrEqual(0.1)
      expect(c.wb.correct >= 0 && c.wb.correct <= 1).toBe(true)
    }
  })
})

// ───────── 분석 ─────────

describe('분석', () => {
  it('분위수는 오름차순이고 0..1', () => {
    for (const [name, img, opts] of scenes()) {
      const st = analyze(img, opts) as Stats
      const q = st.pct
      const seq = [q.p001, q.p01, q.p05, q.p25, q.p50, q.p75, q.p95, q.p99, q.p999]
      for (let i = 1; i < seq.length; i++) expect(seq[i], name).toBeGreaterThanOrEqual(seq[i - 1])
      expect(seq[0] >= 0 && seq[8] <= 1).toBe(true)
      expect(st.span).toBeCloseTo(q.p95 - q.p05, 6)
      for (const v of [st.saturation, st.skin, st.sky, st.green, st.noise, st.wb.confidence, st.clipHigh, st.clipLow, ...Object.values(st.scores)]) expect(v >= 0 && v <= 1, name).toBe(true)
    }
  })

  it('좋은 사진은 아무 판정도 걸리지 않는다', () => {
    const st = analyze(good) as Stats
    expect(st.flags).toEqual({ night: false, backlit: false, highKey: false, lowKey: false, hazy: false })
    expect(st.pct.p50).toBeGreaterThan(0.4)
    expect(st.pct.p50).toBeLessThan(0.56)
    expect(st.wb.confidence).toBeLessThan(0.05)
    expect(st.scores.under).toBeLessThan(0.1)
    expect(st.sky).toBeGreaterThan(0.1)
    expect(st.green).toBeGreaterThan(0.15)
    expect(st.skin).toBeLessThan(0.03)
    expect(st.linearSource).toBe(false)
  })

  it('장면 판정: 야경 · 역광 · 하이키 · 안개 · 노출 부족', () => {
    expect((analyze(S.nightScene()) as Stats).flags.night).toBe(true)
    expect((analyze(S.backlitScene()) as Stats).flags.backlit).toBe(true)
    const snow = analyze(S.snowScene()) as Stats
    expect(snow.flags.highKey).toBe(true)
    expect(snow.flags.hazy).toBe(false)
    const haze = analyze(S.hazed(good)) as Stats
    expect(haze.flags.hazy).toBe(true)
    expect(haze.veil).toBeGreaterThan((analyze(good) as Stats).veil + 0.3)
    const dark = analyze(S.exposed(good, -2)) as Stats
    expect(dark.scores.under).toBeGreaterThan(0.6)
    expect(dark.flags.night).toBe(false)
    expect((analyze(S.exposed(good, 1.3)) as Stats).clipHigh).toBeGreaterThan(0.05)
  })

  it('피부 · 색 풍부함 · 노이즈', () => {
    const face = analyze(S.portraitScene()) as Stats
    expect(face.skin).toBeGreaterThan(0.1)
    expect(face.skinLuma).toBeGreaterThan(0.4)
    const a = analyze(S.desaturated(good)) as Stats
    const b = analyze(good) as Stats
    const c = analyze(S.saturated(good)) as Stats
    expect(a.saturation).toBeLessThan(b.saturation)
    expect(b.saturation).toBeLessThan(c.saturation)
    expect(a.colorfulness).toBeLessThan(b.colorfulness)
    expect(b.colorfulness).toBeLessThan(c.colorfulness)
    expect((analyze(good, { meta: { iso: 100 } as never }) as Stats).noise).toBeLessThan(0.1)
    expect((analyze(good, { meta: { iso: 6400 } as never }) as Stats).noise).toBeGreaterThan(0.6)
  })

  it('색 치우침 추정: 방향 · 신뢰도', () => {
    const blue = (analyze(S.tinted(good, -40)) as Stats).wb
    expect(blue.cast[0]).toBeLessThan(-0.1)
    expect(blue.cast[1]).toBeGreaterThan(0.1)
    expect(blue.warm).toBe(false)
    expect(blue.confidence).toBeGreaterThan(0.4)
    expect(blue.temp).toBeGreaterThan(30)
    const warm = (analyze(S.tinted(good, 40)) as Stats).wb
    expect(warm.warm).toBe(true)
    expect(warm.confidence).toBeGreaterThan(0.5)
    expect(warm.temp).toBeLessThan(-15)
    const green = (analyze(S.tinted(good, 0, -40)) as Stats).wb
    expect(green.tint).toBeGreaterThan(25)
    expect(Math.abs(green.temp)).toBeLessThan(8)
  })

  it('RAW: 1 을 넘는 값이 있으면 선형으로 보고, 기본 톤을 지난 밝기로 잰다', () => {
    const raw = S.rawScene(0)
    const auto = analyze(raw) as Stats
    expect(auto.linearSource).toBe(true)
    expect(auto.whiteLevel).toBeGreaterThan(3)
    const st = analyze(raw, RAW) as Stats
    expect(st.whiteLevel).toBe(4)
    // 표시 밝기 = baseCurve 를 지난 값이라 같은 자료를 sRGB 로 본 것과 다르다
    const asSrgb = analyze(raw, { linearSource: false }) as Stats
    expect(Math.abs(st.pct.p50 - asSrgb.pct.p50)).toBeGreaterThan(0.01)
    expect(st.clipHigh).toBeLessThan(asSrgb.clipHigh)
    expect(predict(st)!.p50).toBeCloseTo(st.pct.p50, 1)
  })

  it('모델의 「아무것도 안 함」 = 분석이 잰 밝기', () => {
    for (const [name, img, opts] of scenes()) {
      const st = analyze(img, opts) as Stats
      const z = predict(st)!
      expect(Math.abs(z.p50 - st.pct.p50), name).toBeLessThan(0.04)
      expect(Math.abs(z.p95 - st.pct.p95), name).toBeLessThan(0.04)
      expect(Math.abs(z.p05 - st.pct.p05), name).toBeLessThan(0.04)
    }
  })
})

// ───────── 방향과 크기 ─────────

describe('자동조정: 방향과 크기', () => {
  it('이미 좋은 사진은 거의 건드리지 않는다', () => {
    const { st, p } = run(good)
    expect(Math.abs(p.light.exposure)).toBeLessThanOrEqual(0.15)
    expect(Math.abs(p.light.contrast)).toBeLessThanOrEqual(8)
    expect(p.light.highlights).toBeGreaterThanOrEqual(-15)
    expect(p.light.highlights).toBeLessThanOrEqual(0)
    expect(p.light.shadows).toBeLessThanOrEqual(10)
    expect(p.light.shadows).toBeGreaterThanOrEqual(0)
    expect(Math.abs(p.light.whites)).toBeLessThanOrEqual(10)
    expect(p.light.blacks).toBeGreaterThanOrEqual(-25)
    expect(p.light.blacks).toBeLessThanOrEqual(0)
    expect(p.wb).toEqual({ temp: 0, tint: 0 })
    expect(p.presence.vibrance).toBeLessThanOrEqual(8)
    expect(p.presence.dehaze).toBeLessThanOrEqual(3)
    expect(p.presence.clarity).toBe(0)
    expect(p.detail.sharpen).toBe(0)
    expect(p.effects).toEqual(nums(defaultParams().effects))
    expect(p.mono.on).toBe(false)
    const a = predict(st)!
    const b = predict(st, p)!
    expect(Math.abs(b.mid - a.mid)).toBeLessThan(0.03)
    expect(Math.abs(b.span - a.span)).toBeLessThan(0.05)
    expect(b.hot).toBeLessThan(0.01)
  })

  it('scene.png(하늘 · 풀 · 사람): 약하게만', () => {
    const { st, p } = run(png)
    expect(Math.abs(p.light.exposure)).toBeLessThanOrEqual(0.3)
    expect(Math.abs(p.wb.temp)).toBeLessThanOrEqual(6)
    expect(Math.abs(p.wb.tint)).toBeLessThanOrEqual(4)
    expect(p.light.contrast).toBeGreaterThanOrEqual(0)
    expect(p.light.contrast).toBeLessThanOrEqual(20)
    expect(p.presence.vibrance).toBeLessThanOrEqual(8)
    expect(Math.abs(predict(st, p)!.mid - predict(st)!.mid)).toBeLessThan(0.04)
    expect(suggestConcept(st)).toBe('landscape')
  })

  it('어둡게 찍힌 낮 사진(노출 실수): 노출을 올리고, 덜 어두우면 덜 올린다', () => {
    const d2 = run(S.exposed(good, -2), 'balanced', DAY)
    const d1 = run(S.exposed(good, -1), 'balanced', DAY)
    expect(d2.st.sceneEv).toBeGreaterThan(11.5)
    expect(d2.st.scores.dusk).toBe(0)
    expect(d2.p.light.exposure).toBeGreaterThanOrEqual(1)
    expect(d2.p.light.exposure).toBeLessThanOrEqual(2.2)
    expect(d1.p.light.exposure).toBeGreaterThanOrEqual(0.3)
    expect(d1.p.light.exposure).toBeLessThanOrEqual(1.1)
    expect(d2.p.light.exposure).toBeGreaterThan(d1.p.light.exposure + 0.4)
    const before = predict(d2.st)!
    const after = predict(d2.st, d2.p)!
    expect(after.mid).toBeGreaterThan(before.mid + 0.12)
    expect(after.mid).toBeGreaterThan(0.38)
    expect(after.mid).toBeLessThan(0.54)
    expect(after.p99).toBeGreaterThan(0.8)
    expect(after.hot).toBeLessThan(0.01)
    // 올려서 드러나는 노이즈
    expect(d2.p.detail.noise).toBeGreaterThan(0)
    const dp = run(S.exposed(png, -2), 'balanced', DAY)
    expect(dp.p.light.exposure).toBeGreaterThanOrEqual(1.2)
    expect(predict(dp.st, dp.p)!.mid).toBeGreaterThan(0.38)
  })

  it('어두운 장면(저녁 · 실내): 조금만 올리고 대비 · 끝점을 끝까지 밀지 않는다', () => {
    const eve = run(S.duskScene(), 'balanced', EVENING)
    expect(eve.st.sceneEv).toBeLessThan(TONE_DUSK.EV[0])
    expect(eve.st.scores.dusk).toBeGreaterThan(0.9)
    expect(eve.st.flags.night).toBe(false)
    const before = predict(eve.st)!
    const after = predict(eve.st, eve.p)!
    // 올리되 상한 안에서
    expect(eve.p.light.exposure).toBeGreaterThanOrEqual(0.3)
    expect(eve.p.light.exposure).toBeLessThanOrEqual(TONE_DUSK.EV_MAX + 0.05)
    expect(after.mid).toBeGreaterThan(before.mid)
    expect(after.p50).toBeLessThanOrEqual(before.p50 * TONE_DUSK.MID_GAIN)
    expect(eve.p.light.whites).toBeLessThanOrEqual(TONE_DUSK.ENDPOINT_LIMIT)
    expect(eve.p.light.blacks).toBeGreaterThanOrEqual(-TONE_DUSK.ENDPOINT_LIMIT)
    expect(eve.p.light.shadows).toBeLessThanOrEqual(15)
    expect(after.hot).toBeLessThan(0.01)
    // 같은 그림이라도 촬영값이 낮이면 노출 실수로 보고 다 고친다
    const day = run(S.duskScene(), 'balanced', DAY)
    expect(day.st.scores.dusk).toBe(0)
    expect(day.p.light.exposure).toBeGreaterThan(eve.p.light.exposure + 0.6)
    expect(day.p.light.contrast).toBeGreaterThan(eve.p.light.contrast)
    expect(day.p.light.whites).toBeGreaterThan(eve.p.light.whites)
    // 촬영값이 없으면 어두운 장면으로 본다
    const bare = run(S.duskScene())
    expect(bare.st.sceneEv).toBeNull()
    expect(bare.p.light).toEqual(eve.p.light)
    const bare2 = run(S.exposed(good, -2))
    expect(bare2.p.light.exposure).toBeGreaterThanOrEqual(0.5)
    expect(bare2.p.light.exposure).toBeLessThanOrEqual(0.95)
    expect(predict(bare2.st, bare2.p)!.mid).toBeLessThan(predict(bare2.st)!.mid * TONE_DUSK.MID_GAIN)
    // 조금 어두운 사진은 묶지 않는다
    expect(run(S.exposed(good, -1)).st.scores.dusk).toBeLessThan(0.1)
    // 밝은 곳이 넓으면(역광) 어두운 장면이 아니다
    expect((analyze(S.backlitScene(), EVENING) as Stats).scores.dusk).toBe(0)
  })

  it('어두운 장면의 컨셉: 야경은 더 어둡게, 역광 살리기는 더 밝게, 어느 것도 끝까지 밀지 않는다', () => {
    const st = analyze(S.duskScene(), EVENING) as Stats
    const before = predict(st)!
    const of = (id: string): { p: Full; mid: number; p50: number } => {
      const p = autoAdjust(st, id) as Full
      const a = predict(st, p)!
      return { p, mid: a.mid, p50: a.p50 }
    }
    const bal = of('balanced')
    const night = of('night')
    const back = of('backlight')
    expect(night.p.light.exposure).toBeLessThan(bal.p.light.exposure)
    expect(night.mid).toBeLessThan(bal.mid)
    expect(back.p.light.exposure).toBeGreaterThan(bal.p.light.exposure + 0.3)
    expect(back.mid).toBeGreaterThan(bal.mid + 0.04)
    for (const c of AUTO_CONCEPTS) {
      const r = of(c.id)
      const loose = c.id === 'backlight'
      expect(r.p.light.exposure, `${c.id} 노출`).toBeLessThanOrEqual(loose ? 1.6 : TONE_DUSK.EV_MAX + 0.05)
      expect(r.p50, `${c.id} 중간 밝기`).toBeLessThanOrEqual(before.p50 * (loose ? 2.2 : TONE_DUSK.MID_GAIN))
      expect(r.p.light.whites, `${c.id} 화이트`).toBeLessThan(40)
      expect(r.p.light.blacks, `${c.id} 블랙`).toBeGreaterThan(-40)
      expect(r.p.light.contrast, `${c.id} 대비`).toBeLessThanOrEqual(45)
    }
  })

  it('밝은 사진: 노출을 내린다(넘친 흰색은 회색으로 만들지 않을 만큼)', () => {
    const { st, p } = run(S.exposed(good, 1.3))
    expect(p.light.exposure).toBeLessThanOrEqual(-0.2)
    expect(p.light.exposure).toBeGreaterThanOrEqual(-1.3)
    expect(p.light.highlights).toBeLessThanOrEqual(0)
    const before = predict(st)!
    const after = predict(st, p)!
    expect(after.mid).toBeLessThan(before.mid - 0.04)
    expect(after.mid).toBeGreaterThan(0.45)
    expect(after.p99).toBeGreaterThan(0.85)
  })

  it('푸른 사진: 따뜻하게(temp +), 무채색 자리의 치우침이 준다', () => {
    const img = S.tinted(good, -40)
    const { p } = run(img)
    expect(p.wb.temp).toBeGreaterThanOrEqual(15)
    expect(Math.abs(p.wb.tint)).toBeLessThanOrEqual(8)
    const before = castOf(S.neutralPatch(img))
    const after = castOf(afterWb(img, p))
    expect(before).toBeGreaterThan(0.3)
    expect(after).toBeLessThan(before * 0.65)
    // 지나쳐서 누렇게 되지는 않는다
    expect(warmOf(afterWb(img, p))).toBeLessThan(0.05)
  })

  it('누런 사진: 차갑게(temp −), 따뜻함은 조금 남긴다', () => {
    const img = S.tinted(good, 40)
    const { p } = run(img)
    expect(p.wb.temp).toBeLessThanOrEqual(-8)
    expect(p.wb.temp).toBeGreaterThanOrEqual(-30)
    expect(Math.abs(p.wb.tint)).toBeLessThanOrEqual(8)
    const before = castOf(S.neutralPatch(img))
    const after = castOf(afterWb(img, p))
    expect(after).toBeLessThan(before * 0.75)
    expect(warmOf(afterWb(img, p))).toBeGreaterThan(0)
  })

  it('초록 낀 사진: tint + 로 고친다', () => {
    const img = S.tinted(good, 0, -40)
    const { p } = run(img)
    expect(p.wb.tint).toBeGreaterThanOrEqual(15)
    expect(Math.abs(p.wb.temp)).toBeLessThanOrEqual(8)
    expect(castOf(afterWb(img, p))).toBeLessThan(castOf(S.neutralPatch(img)) * 0.5)
  })

  it('autoWb 는 자동조정보다 더 많이 고친다', () => {
    for (const [temp, tint] of [
      [-40, 0],
      [40, 0],
      [-25, 20],
    ]) {
      const img = S.tinted(good, temp, tint)
      const st = analyze(img)
      const w = autoWb(st)
      const before = castOf(S.neutralPatch(img))
      expect(castOf(afterWb(img, w)), `${temp}/${tint}`).toBeLessThan(before * 0.45)
      expect(castOf(afterWb(img, w))).toBeLessThanOrEqual(castOf(afterWb(img, autoAdjust(st, 'balanced'))) + 0.02)
    }
    expect(autoWb(analyze(good)).wb).toEqual({ temp: 0, tint: 0 })
  })

  it('화이트밸런스는 선형 곱이라 노출과 무관하게 같은 답', () => {
    const a = run(S.tinted(good, -40)).p.wb
    const b = run(S.exposed(S.tinted(good, -40), -1)).p.wb
    expect(Math.abs(a.temp - b.temp)).toBeLessThanOrEqual(8)
  })

  it('대비 낮은 사진: 대비 + · 화이트 + · 블랙 −', () => {
    const { st, p } = run(S.flattened(good))
    expect(p.light.contrast).toBeGreaterThanOrEqual(15)
    expect(p.light.whites).toBeGreaterThan(0)
    expect(p.light.blacks).toBeLessThan(0)
    expect(Math.abs(p.light.exposure)).toBeLessThan(0.3)
    expect(predict(st, p)!.span).toBeGreaterThan(predict(st)!.span + 0.06)
    const pp = run(S.flattened(png))
    expect(pp.p.light.contrast).toBeGreaterThanOrEqual(15)
    expect(predict(pp.st, pp.p)!.span).toBeGreaterThan(predict(pp.st)!.span + 0.05)
  })

  it('안개: 디헤이즈 + 대비, 더 밝게 하지 않는다', () => {
    const { st, p } = run(S.hazed(good))
    expect(p.presence.dehaze).toBeGreaterThanOrEqual(25)
    expect(p.light.contrast).toBeGreaterThan(0)
    expect(p.light.exposure).toBeLessThanOrEqual(0.1)
    const before = predict(st)!
    const after = predict(st, p)!
    expect(after.span).toBeGreaterThan(before.span + 0.05)
    expect(after.p01).toBeLessThan(before.p01 - 0.04)
    expect(run(S.hazed(good, 0.75)).p.presence.dehaze).toBeLessThan(p.presence.dehaze)
    expect(run(good).p.presence.dehaze).toBe(0)
  })

  it('색 빠진 사진: 생동감 +, 진한 사진은 그대로, 흑백 사진은 건드리지 않는다', () => {
    expect(run(S.desaturated(good)).p.presence.vibrance).toBeGreaterThanOrEqual(12)
    expect(run(S.saturated(good)).p.presence.vibrance).toBe(0)
    const gray = run(S.desaturated(good, 0), 'vivid').p
    expect(gray.presence.vibrance).toBe(0)
    expect(gray.presence.saturation).toBe(0)
    expect(gray.wb).toEqual({ temp: 0, tint: 0 })
  })

  it('야경: 어둡게 지키고 불빛 색을 지킨다', () => {
    const { st, p } = run(S.nightScene(), 'balanced', { meta: { iso: 6400 } as never })
    expect(st.flags.night).toBe(true)
    expect(p.light.exposure).toBeLessThanOrEqual(0.6)
    expect(p.light.exposure).toBeGreaterThanOrEqual(-0.1)
    expect(p.light.shadows).toBeLessThanOrEqual(30)
    expect(p.light.contrast).toBeLessThanOrEqual(10)
    expect(Math.abs(p.wb.temp)).toBeLessThanOrEqual(8)
    expect(predict(st, p)!.mid).toBeLessThan(0.2)
    expect(predict(st, p)!.mid).toBeGreaterThanOrEqual(predict(st)!.mid - 0.01)
    expect(p.detail.noise).toBeGreaterThanOrEqual(30)
    expect(p.detail.colorNoise).toBeGreaterThanOrEqual(20)
    expect(suggestConcept(st)).toBe('night')
    const n = autoAdjust(st, 'night') as Full
    expect(n.detail.noise).toBeGreaterThan(p.detail.noise)
    expect(n.light.highlights).toBeLessThan(0)
    expect(predict(st, n)!.mid).toBeLessThan(0.2)
  })

  it('인물: 얼굴을 어둡게 하지 않고, 인물 컨셉은 피부를 부드럽고 따뜻하게', () => {
    const { st, p } = run(S.portraitScene())
    expect(suggestConcept(st)).toBe('portrait')
    expect(p.light.exposure).toBeGreaterThanOrEqual(-0.2)
    expect(p.light.exposure).toBeLessThanOrEqual(0.5)
    const f = autoAdjust(st, 'portrait') as Full
    expect(f.presence.texture).toBeLessThan(0)
    expect(f.presence.clarity).toBeLessThanOrEqual(0)
    expect(f.wb.temp).toBeGreaterThan(p.wb.temp)
    expect(f.light.contrast).toBeLessThanOrEqual(p.light.contrast)
    const v = autoAdjust(st, 'vivid') as Full
    const vGood = autoAdjust(analyze(good), 'vivid') as Full
    // 피부가 넓으면 선명 컨셉도 명료도를 아낀다
    expect(v.presence.clarity).toBeLessThan(vGood.presence.clarity)
    // 어두운 인물은 얼굴 밝기까지 올린다
    const dim = run(S.exposed(S.portraitScene(), -1.2))
    expect(dim.p.light.exposure).toBeGreaterThanOrEqual(0.6)
  })

  it('역광: 그림자를 열고 하이라이트를 지킨다', () => {
    const { st, p } = run(S.backlitScene())
    expect(st.flags.backlit).toBe(true)
    expect(p.light.shadows).toBeGreaterThanOrEqual(25)
    expect(p.light.highlights).toBeLessThanOrEqual(-15)
    expect(p.light.exposure).toBeGreaterThan(0)
    const before = predict(st)!
    const after = predict(st, p)!
    expect(after.p05).toBeGreaterThan(before.p05 + 0.03)
    expect(after.mid).toBeGreaterThan(before.mid + 0.04)
    expect(after.hot).toBeLessThan(0.02)
    expect(suggestConcept(st)).toBe('backlight')
    const b = autoAdjust(st, 'backlight') as Full
    expect(b.light.shadows).toBeGreaterThanOrEqual(p.light.shadows)
  })

  it('하이키(눈밭): 밝게 유지', () => {
    const { st, p } = run(S.snowScene())
    expect(p.light.exposure).toBeGreaterThanOrEqual(-0.5)
    expect(predict(st, p)!.mid).toBeGreaterThan(0.72)
    expect(p.presence.dehaze).toBeLessThanOrEqual(12)
    expect(p.light.contrast).toBeLessThanOrEqual(25)
  })

  it('문서: 깨끗하게 컨셉이 종이를 희게 · 누런 기를 뺀다. 풍경에서는 날리지 않는다', () => {
    const doc = S.documentScene()
    const { st, p } = run(doc, 'clean')
    expect(st.paper).toBeGreaterThan(0.6)
    expect(p.light.exposure).toBeGreaterThan(0.5)
    expect(p.wb.temp).toBeLessThan(-5)
    const before = predict(st)!
    const after = predict(st, p)!
    expect(after.p50).toBeGreaterThan(0.85)
    expect(after.p50).toBeGreaterThan(before.p50 + 0.2)
    expect(after.p05).toBeLessThan(0.45)
    const land = run(good, 'clean')
    expect(land.st.paper).toBeLessThan(0.15)
    expect(Math.abs(land.p.light.exposure)).toBeLessThanOrEqual(0.3)
    expect(predict(land.st, land.p)!.hot).toBeLessThan(0.02)
  })

  it('RAW: 기본 선명 · 색 노이즈, 노출 방향, ISO 만큼 노이즈 줄이기', () => {
    const ok = run(S.rawScene(0), 'balanced', RAW)
    expect(ok.p.detail.sharpen).toBeGreaterThanOrEqual(25)
    expect(ok.p.detail.colorNoise).toBeGreaterThanOrEqual(20)
    expect(Math.abs(ok.p.light.exposure)).toBeLessThanOrEqual(0.35)
    // 합성 RAW 는 화면 값을 장면 값으로 쓴 것이라 기본 톤의 대비가 한 번 더 걸린다(99% 밝기가 높아 덜 당긴다)
    const dark = run(S.rawScene(-1.5), 'balanced', { ...RAW, ...DAY })
    expect(dark.p.light.exposure).toBeGreaterThanOrEqual(0.2)
    expect(dark.p.light.exposure).toBeLessThanOrEqual(1.6)
    expect(predict(dark.st, dark.p)!.mid).toBeGreaterThan(predict(dark.st)!.mid + 0.05)
    const hot = run(S.rawScene(1), 'balanced', RAW)
    expect(hot.p.light.exposure).toBeLessThanOrEqual(-0.4)
    expect(hot.p.light.highlights).toBeLessThanOrEqual(0)
    expect(predict(hot.st, hot.p)!.mid).toBeLessThan(predict(hot.st)!.mid - 0.05)
    const iso = run(S.rawScene(0), 'balanced', { ...RAW, meta: { iso: 3200 } as never })
    expect(iso.p.detail.noise).toBeGreaterThan(ok.p.detail.noise + 15)
    expect(iso.p.detail.sharpen).toBeLessThan(ok.p.detail.sharpen)
  })

  it('분석 때 안 준 정보(선형 · ISO)를 자동조정 때 주면 그 기준으로 다시 잰다', () => {
    const raw = S.rawScene(-1)
    // 1 을 넘는 값이 없어 선형인지 모르는 RAW
    const dim: AnalysisImage = { width: raw.width, height: raw.height, data: raw.data.map((v) => Math.min(v, 0.98)) }
    const plain = analyze(dim)
    expect((plain as Stats).linearSource).toBe(false)
    const a = autoAdjust(plain, 'balanced', { linearSource: true }) as Full
    const b = autoAdjust(analyze(dim, { linearSource: true }), 'balanced') as Full
    expect(a).toEqual(b)
    expect(a.detail.sharpen).toBeGreaterThan(0)
    const c = autoAdjust(analyze(good), 'balanced', { meta: { iso: 6400 } as never }) as Full
    expect(c.detail.noise).toBeGreaterThan(20)
  })
})

// ───────── 컨셉 ─────────

describe('컨셉', () => {
  it('성격이 드러난다', () => {
    const st = analyze(good)
    const by = (id: string): Full => autoAdjust(st, id) as Full
    const base = by('balanced')
    expect(by('vivid').presence.vibrance).toBeGreaterThan(base.presence.vibrance + 15)
    expect(by('vivid').light.contrast).toBeGreaterThan(base.light.contrast)
    expect(by('soft').light.contrast).toBeLessThan(base.light.contrast)
    expect(by('soft').presence.clarity).toBeLessThan(0)
    expect(by('soft').light.exposure).toBeGreaterThan(base.light.exposure)
    expect(by('landscape').hsl.sat![3]).toBeGreaterThan(0)
    expect(by('landscape').hsl.lum![5]).toBeLessThan(0)
    expect(by('landscape').presence.clarity).toBeGreaterThan(0)
    expect(by('food').wb.temp).toBeGreaterThan(base.wb.temp)
    expect(by('dramatic').light.contrast).toBeGreaterThan(by('vivid').light.contrast)
    expect(by('dramatic').effects.vignette).toBeLessThan(0)
    expect(by('dramatic').presence.clarity).toBeGreaterThan(by('vivid').presence.clarity)
    expect(by('film').effects.grain).toBeGreaterThan(0)
    expect(by('film').effects.fade).toBeGreaterThan(0)
    expect(by('film').curve.rgb!.length).toBeGreaterThan(2)
    expect(by('film').grading.shadows!.s).toBeGreaterThan(0)
    expect(by('golden').wb.temp).toBeGreaterThan(by('food').wb.temp)
    expect(by('mono').mono.on).toBe(true)
    expect(by('mono').mono.mix!.some((v) => v !== 0)).toBe(true)
    for (const c of AUTO_CONCEPTS) if (c.id !== 'mono') expect(by(c.id).mono.on, c.id).toBe(false)
    expect(base.curve).toEqual(defaultParams().curve)
    expect(base.grading).toEqual(defaultParams().grading)
    // 서로 다른 결과
    const seen = new Set(AUTO_CONCEPTS.map((c) => JSON.stringify(by(c.id))))
    expect(seen.size).toBe(AUTO_CONCEPTS.length)
  })

  it('사진에 따라 양이 달라진다: 이미 센 대비 · 진한 색에는 덜 더한다', () => {
    const harsh = S.flattened(good, 1.6)
    for (const id of ['vivid', 'dramatic', 'mono']) {
      const a = (autoAdjust(analyze(good), id) as Full).light.contrast
      const b = (autoAdjust(analyze(harsh), id) as Full).light.contrast
      const c = (autoAdjust(analyze(S.flattened(good)), id) as Full).light.contrast
      expect(b, id).toBeLessThan(a)
      expect(c, id).toBeGreaterThan(a)
    }
    const vib = (img: AnalysisImage): number => (autoAdjust(analyze(img), 'vivid') as Full).presence.vibrance
    expect(vib(S.saturated(good))).toBeLessThan(vib(good))
    expect(vib(good)).toBeLessThan(vib(S.desaturated(good)))
    // 누런 사진에는 따뜻함을 덜 더한다
    const warmAdd = (img: AnalysisImage): number => (autoAdjust(analyze(img), 'food') as Full).wb.temp - (autoAdjust(analyze(img), 'balanced') as Full).wb.temp
    expect(warmAdd(S.tinted(good, 60))).toBeLessThan(warmAdd(good))
    // 노이즈가 많으면 선명 · 그레인을 줄인다
    const noisy = analyze(good, { meta: { iso: 12800 } as never })
    expect((autoAdjust(noisy, 'vivid') as Full).detail.sharpen).toBeLessThan((autoAdjust(analyze(good), 'vivid') as Full).detail.sharpen)
    expect((autoAdjust(noisy, 'film') as Full).effects.grain).toBeLessThan((autoAdjust(analyze(good), 'film') as Full).effects.grain)
  })

  it('어느 컨셉도 사진을 망치지 않는다: 중간 밝기 · 넘침이 쓸 만한 범위', () => {
    for (const [name, img, opts] of scenes()) {
      const st = analyze(img, opts) as Stats
      const before = predict(st)!
      for (const c of AUTO_CONCEPTS) {
        const p = autoAdjust(st, c.id) as Full
        const after = predict(st, p)!
        const paper = c.id === 'clean' && st.paper > 0.15
        if (!paper) {
          expect(after.hot, `${name}/${c.id} 넘침`).toBeLessThan(0.03)
          // 어두운 장면은 어둡게 남는다
          if (st.scores.dusk >= 0.5) expect(after.mid, `${name}/${c.id} 저녁`).toBeGreaterThan(before.mid - 0.03)
          else if (!st.flags.night && !st.flags.highKey && !st.flags.hazy) expect(after.mid, `${name}/${c.id} 어두움`).toBeGreaterThan(0.28)
          if (!st.flags.night && !st.flags.highKey && !st.flags.hazy) {
            expect(after.mid, `${name}/${c.id} 밝음`).toBeLessThan(0.68)
          }
        }
        if (st.flags.night) expect(after.mid, `${name}/${c.id} 야경`).toBeLessThan(0.25)
        expect(Math.abs(p.light.exposure), `${name}/${c.id} 노출`).toBeLessThanOrEqual(2.2)
        expect(after.span, `${name}/${c.id} 폭`).toBeGreaterThan(Math.min(before.span, 0.5) - 0.12)
      }
    }
  }, 30000)
})

// ───────── 속도 ─────────

describe('속도', () => {
  it('분석 한 번 + 컨셉 전부가 넉넉한 시간 안에(세기만 바꾸면 다시 풀지 않는다)', () => {
    const img = S.exposed(good, -1)
    for (const c of AUTO_CONCEPTS) autoAdjust(analyze(img), c.id)
    const t0 = performance.now()
    const st = analyze(img)
    const t1 = performance.now()
    for (const c of AUTO_CONCEPTS) autoAdjust(st, c.id)
    const t2 = performance.now()
    for (let s = 0; s <= 150; s++) for (const c of AUTO_CONCEPTS) autoAdjust(st, c.id, { strength: s })
    const t3 = performance.now()
    console.log(`분석 ${(t1 - t0).toFixed(1)}ms · 컨셉 ${AUTO_CONCEPTS.length}개 ${(t2 - t1).toFixed(1)}ms · 세기 바꾸기 ${((t3 - t2) / (151 * AUTO_CONCEPTS.length)).toFixed(3)}ms/번`)
    expect(t1 - t0).toBeLessThan(1500)
    expect(t2 - t1).toBeLessThan(3000)
    expect((t3 - t2) / (151 * AUTO_CONCEPTS.length)).toBeLessThan(1)
  }, 30000)
})

// ───────── 엔진과 맞물림 ─────────

describe('모델', () => {
  it('sRGB 장면 곡선 수(SCENE_M · SCENE_C)는 중간 회색을 지키고, RAW 기본 톤은 core/color.ts 를 그대로 쓴다', () => {
    const raw = (x: number): number => 1 / (1 + Math.pow(MODEL.SCENE_M / x, MODEL.SCENE_C))
    expect(raw(0.18)).toBeCloseTo(0.18, 3)
    // 선형 원본의 회색 계단: 예측한 표시 밝기 = baseCurve 를 지난 값
    const white = 4
    const levels = [0.02, 0.09, 0.18, 0.7, 2.5]
    const w = levels.length
    const data = new Float32Array(w * 8 * 3)
    for (let y = 0; y < 8; y++) for (let x = 0; x < w; x++) data.fill(levels[x], (y * w + x) * 3, (y * w + x) * 3 + 3)
    const z = predict(analyze({ width: w, height: 8, data }, { linearSource: true, whiteLevel: white }))!
    const enc = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055)
    expect(z.p50).toBeGreaterThan(enc(baseCurve(0.18, white)) - 0.02)
    expect(z.p50).toBeLessThan(enc(baseCurve(0.18, white)) + 0.02)
  })

  it('엔진 tuning.ts 의 같은 이름 수를 따라 쓴다(이름이 바뀌면 여기서 걸린다)', () => {
    const found = import.meta.glob('../../src/engine/tuning.ts', { eager: true }) as Record<string, Record<string, unknown>>
    const tuning = Object.values(found)[0]
    if (!tuning) return
    const missing: string[] = []
    for (const [k, v] of Object.entries(MODEL)) {
      if (typeof tuning[k] !== 'number') missing.push(k)
      else expect(tuning[k], k).toBeCloseTo(v, 9)
    }
    expect(missing, '엔진에 없는 이름').toEqual([])
  })

  it('예측은 슬라이더 방향을 따른다', () => {
    const st = analyze(good)
    const z = predict(st)!
    expect(predict(st, { light: { exposure: 1 } })!.mid).toBeGreaterThan(z.mid + 0.08)
    expect(predict(st, { light: { exposure: -1 } })!.mid).toBeLessThan(z.mid - 0.08)
    expect(predict(st, { light: { contrast: 50 } })!.span).toBeGreaterThan(z.span + 0.02)
    expect(predict(st, { light: { contrast: -50 } })!.span).toBeLessThan(z.span - 0.02)
    expect(predict(st, { light: { highlights: -80 } })!.p95).toBeLessThan(z.p95 - 0.02)
    expect(predict(st, { light: { shadows: 80 } })!.p05).toBeGreaterThan(z.p05 + 0.02)
    expect(Math.abs(predict(st, { light: { shadows: 80 } })!.p95 - z.p95)).toBeLessThan(0.02)
    expect(predict(st, { light: { whites: 60 } })!.p99).toBeGreaterThanOrEqual(z.p99)
    expect(predict(st, { light: { blacks: -60 } })!.p05).toBeLessThan(z.p05)
    expect(predict(analyze(S.hazed(good)), { presence: { dehaze: 60 } })!.span).toBeGreaterThan(predict(analyze(S.hazed(good)))!.span + 0.05)
    // sRGB 원본은 노출을 올려도 눌러 담아 넘치지 않는다
    expect(predict(st, { light: { exposure: 0.5 } })!.hot).toBeLessThan(0.05)
    const g = wbGains(30, 0)
    expect(g[0]).toBeGreaterThan(g[2])
  })
})
