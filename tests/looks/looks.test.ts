// 필터 자료가 규격 · 범위에 맞는지
import { describe, expect, it } from 'vitest'
import { curveLut } from '../../src/core/color'
import { SLIDERS, defaultParams } from '../../src/core/defaults'
import type { CurvePoint, GradeWheel, Look, LookGroup } from '../../src/core/types'
import { LOOKS, LOOK_GROUPS, getLook } from '../../src/looks'

const GROUP_IDS: LookGroup[] = ['basic', 'film', 'cinema', 'vintage', 'mood', 'portrait', 'landscape', 'food', 'mono']
const SECTIONS = ['wb', 'light', 'presence', 'curve', 'hsl', 'grading', 'mono', 'detail', 'effects']
const WHEELS = ['shadows', 'midtones', 'highlights', 'global'] as const
// 상표 · 제품 이름
const BRANDS =
  /kodak|fuji|portra|velvia|provia|astia|ektar|ektachrome|kodachrome|superia|tri-?x|ilford|hp5|agfa|polaroid|leica|vsco|lightroom|cinestill|instax|lomo|snapseed|코닥|후지|포트라|벨비아|폴라로이드|라이카|일포드|아그파|로모|인스탁스/i

// 과하지 않게 — 세기 100 값의 크기 한도
const LIMIT = {
  slider: 40, // wb · light · presence
  exposure: 0.5,
  gradeS: 30,
  hsl: 40,
  grain: 50,
  vignette: 50,
  fade: 40,
  glow: 40,
  halation: 40,
}
// 성격상 한도를 넘겨도 되는 값(필터 id → 경로)
const OVER: Record<string, string[]> = {
  'vin-album': ['presence.saturation'],
}

const rec = (v: unknown): Record<string, unknown> => (v ?? {}) as Record<string, unknown>
const curvesOf = (l: Look): [string, CurvePoint[]][] => Object.entries(rec(l.patch.curve)) as [string, CurvePoint[]][]

describe('필터 목록', () => {
  it('45개 안팎, 흑백 10개 이상', () => {
    expect(LOOKS.length).toBeGreaterThanOrEqual(40)
    expect(LOOKS.length).toBeLessThanOrEqual(56)
    expect(LOOKS.filter((l) => l.group === 'mono').length).toBeGreaterThanOrEqual(10)
  })

  it('묶음 9개가 모두 있고 묶음마다 3개 이상, 묶음 순서대로 놓인다', () => {
    expect(LOOK_GROUPS.map((g) => g.id)).toEqual(GROUP_IDS)
    for (const g of LOOK_GROUPS) {
      expect(g.name.ko.length).toBeGreaterThan(0)
      expect(g.name.en.length).toBeGreaterThan(0)
      expect(LOOKS.filter((l) => l.group === g.id).length, g.id).toBeGreaterThanOrEqual(3)
    }
    const order = LOOKS.map((l) => GROUP_IDS.indexOf(l.group))
    expect(order).toEqual([...order].sort((a, b) => a - b))
  })

  it('id 는 겹치지 않고 getLook 으로 찾는다', () => {
    const ids = new Set(LOOKS.map((l) => l.id))
    expect(ids.size).toBe(LOOKS.length)
    for (const l of LOOKS) {
      expect(l.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)+$/)
      expect(getLook(l.id)).toBe(l)
    }
    expect(getLook(null)).toBeUndefined()
    expect(getLook('없는-필터')).toBeUndefined()
  })

  it('이름은 한 · 영이 있고 겹치지 않으며 상표를 쓰지 않는다', () => {
    const ko = new Set<string>()
    const en = new Set<string>()
    for (const l of LOOKS) {
      expect(l.name.ko.trim().length, l.id).toBeGreaterThan(0)
      expect(l.name.en.trim().length, l.id).toBeGreaterThan(0)
      expect(l.name.ko.length, l.id).toBeLessThanOrEqual(10)
      expect(l.name.en.length, l.id).toBeLessThanOrEqual(16)
      expect(`${l.name.ko} ${l.name.en} ${l.desc?.ko ?? ''} ${l.desc?.en ?? ''}`, l.id).not.toMatch(BRANDS)
      if (l.desc) {
        expect(l.desc.ko.trim().length, l.id).toBeGreaterThan(0)
        expect(l.desc.en.trim().length, l.id).toBeGreaterThan(0)
      }
      ko.add(l.name.ko)
      en.add(l.name.en)
    }
    expect(ko.size).toBe(LOOKS.length)
    expect(en.size).toBe(LOOKS.length)
  })
})

describe('필터 값', () => {
  const def = defaultParams() as unknown as Record<string, Record<string, unknown>>

  it('편집값에 있는 구역 · 키만 쓴다', () => {
    for (const l of LOOKS) {
      const keys = Object.keys(l.patch)
      expect(keys.length, l.id).toBeGreaterThan(0)
      for (const sec of keys) {
        expect(SECTIONS, `${l.id} ${sec}`).toContain(sec)
        for (const key of Object.keys(rec((l.patch as Record<string, unknown>)[sec]))) expect(def[sec], `${l.id} ${sec}.${key}`).toHaveProperty(key)
      }
    }
  })

  it('슬라이더 값은 숫자이고 과하지 않다', () => {
    for (const l of LOOKS) {
      for (const sec of ['wb', 'light', 'presence', 'detail', 'effects'] as const) {
        for (const [key, v] of Object.entries(rec(l.patch[sec]))) {
          const path = `${sec}.${key}`
          const spec = SLIDERS[path]
          expect(spec, `${l.id} ${path}`).toBeDefined()
          expect(Number.isFinite(v), `${l.id} ${path}`).toBe(true)
          // 기본값에 더했을 때 범위 안
          expect(spec.def + (v as number), `${l.id} ${path}`).toBeGreaterThanOrEqual(spec.min)
          expect(spec.def + (v as number), `${l.id} ${path}`).toBeLessThanOrEqual(spec.max)
        }
      }
      for (const sec of ['wb', 'light', 'presence'] as const) {
        for (const [key, v] of Object.entries(rec(l.patch[sec]))) {
          const limit = key === 'exposure' ? LIMIT.exposure : LIMIT.slider
          if (OVER[l.id]?.includes(`${sec}.${key}`)) continue
          expect(Math.abs(v as number), `${l.id} ${sec}.${key}`).toBeLessThanOrEqual(limit)
        }
      }
      const fx = rec(l.patch.effects) as Record<string, number | undefined>
      expect(fx.grain ?? 0, l.id).toBeGreaterThanOrEqual(0)
      expect(fx.grain ?? 0, l.id).toBeLessThanOrEqual(LIMIT.grain)
      expect(Math.abs(fx.vignette ?? 0), l.id).toBeLessThanOrEqual(LIMIT.vignette)
      expect(fx.fade ?? 0, l.id).toBeGreaterThanOrEqual(0)
      expect(fx.fade ?? 0, l.id).toBeLessThanOrEqual(LIMIT.fade)
      expect(fx.glow ?? 0, l.id).toBeGreaterThanOrEqual(0)
      expect(fx.glow ?? 0, l.id).toBeLessThanOrEqual(LIMIT.glow)
      expect(fx.halation ?? 0, l.id).toBeGreaterThanOrEqual(0)
      expect(fx.halation ?? 0, l.id).toBeLessThanOrEqual(LIMIT.halation)
      const dt = rec(l.patch.detail) as Record<string, number | undefined>
      for (const v of Object.values(dt)) expect(v ?? 0, `${l.id} detail`).toBeGreaterThanOrEqual(0)
    }
  })

  it('색상 8칸은 길이 8, 색 필터는 ±40 안쪽', () => {
    for (const l of LOOKS) {
      for (const key of ['hue', 'sat', 'lum'] as const) {
        const a = l.patch.hsl?.[key]
        if (!a) continue
        expect(a.length, `${l.id} hsl.${key}`).toBe(8)
        for (const v of a) {
          expect(Number.isFinite(v)).toBe(true)
          expect(Math.abs(v), `${l.id} hsl.${key}`).toBeLessThanOrEqual(LIMIT.hsl)
        }
      }
      const mix = l.patch.mono?.mix
      if (mix) {
        expect(mix.length, `${l.id} mono.mix`).toBe(8)
        for (const v of mix) expect(Math.abs(v), `${l.id} mono.mix`).toBeLessThanOrEqual(100)
      }
    }
  })

  it('색 보정 바퀴: 색상 0..360, 채도 30 안쪽', () => {
    for (const l of LOOKS) {
      const g = rec(l.patch.grading)
      for (const key of WHEELS) {
        const w = g[key] as GradeWheel | undefined
        if (!w) continue
        expect(w.h, `${l.id} ${key}.h`).toBeGreaterThanOrEqual(0)
        expect(w.h, `${l.id} ${key}.h`).toBeLessThan(360)
        expect(w.s, `${l.id} ${key}.s`).toBeGreaterThanOrEqual(0)
        expect(w.s, `${l.id} ${key}.s`).toBeLessThanOrEqual(LIMIT.gradeS)
        expect(Math.abs(w.l), `${l.id} ${key}.l`).toBeLessThanOrEqual(30)
      }
      const blending = (g.blending as number | undefined) ?? 0
      const balance = (g.balance as number | undefined) ?? 0
      expect(SLIDERS['grading.blending'].def + blending, l.id).toBeLessThanOrEqual(100)
      expect(SLIDERS['grading.blending'].def + blending, l.id).toBeGreaterThanOrEqual(0)
      expect(Math.abs(balance), l.id).toBeLessThanOrEqual(40)
    }
  })

  it('흑백 묶음만 mono.on, 흑백 묶음은 모두 mono.on', () => {
    for (const l of LOOKS) expect(l.patch.mono?.on === true, l.id).toBe(l.group === 'mono')
  })

  it('흑백은 색 필터(mix)와 조색(grading)이 고루 있다', () => {
    const mono = LOOKS.filter((l) => l.group === 'mono')
    const mixed = mono.filter((l) => l.patch.mono?.mix?.some((v) => Math.abs(v) >= 20))
    const toned = mono.filter((l) => WHEELS.some((k) => ((rec(l.patch.grading)[k] as GradeWheel | undefined)?.s ?? 0) >= 10))
    expect(mixed.length).toBeGreaterThanOrEqual(3)
    expect(toned.length).toBeGreaterThanOrEqual(3)
    // 조색 색상이 서로 다르다(갈색 · 보라 · 파랑)
    const hues = toned.map((l) => (rec(l.patch.grading).shadows as GradeWheel).h)
    for (let i = 0; i < hues.length; i++)
      for (let j = i + 1; j < hues.length; j++) {
        const d = Math.abs(hues[i] - hues[j])
        expect(Math.min(d, 360 - d), `${toned[i].id} ${toned[j].id}`).toBeGreaterThan(30)
      }
  })

  it('곡선: 0 에서 1 까지, 오름차순, 뒤집히지 않는다', () => {
    for (const l of LOOKS) {
      for (const [ch, pts] of curvesOf(l)) {
        const tag = `${l.id} curve.${ch}`
        expect(['rgb', 'r', 'g', 'b'], tag).toContain(ch)
        expect(pts.length, tag).toBeGreaterThanOrEqual(2)
        expect(pts[0][0], tag).toBe(0)
        expect(pts[pts.length - 1][0], tag).toBe(1)
        for (let i = 0; i < pts.length; i++) {
          expect(pts[i].length, tag).toBe(2)
          expect(pts[i][1], tag).toBeGreaterThanOrEqual(0)
          expect(pts[i][1], tag).toBeLessThanOrEqual(1)
          if (i > 0) {
            expect(pts[i][0], tag).toBeGreaterThan(pts[i - 1][0])
            expect(pts[i][1], tag).toBeGreaterThanOrEqual(pts[i - 1][1])
          }
          // 항등에서 너무 멀지 않게
          expect(Math.abs(pts[i][1] - pts[i][0]), tag).toBeLessThanOrEqual(0.15)
        }
        const lut = curveLut(pts, 256)
        for (let i = 1; i < lut.length; i++) expect(lut[i], tag).toBeGreaterThanOrEqual(lut[i - 1] - 1e-6)
      }
    }
  })

  it('검정 띄우기는 곡선과 fade 중 한쪽만', () => {
    for (const l of LOOKS) {
      const fade = l.patch.effects?.fade ?? 0
      if (fade <= 0) continue
      for (const [ch, pts] of curvesOf(l)) expect(pts[0][1], `${l.id} curve.${ch}`).toBe(0)
    }
  })
})
