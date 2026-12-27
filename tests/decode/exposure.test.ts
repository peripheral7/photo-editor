import { describe, expect, it } from 'vitest'
import { baseCurve } from '../../src/core/color'
import { asShotKelvin, BASE_EV_MAX, BASE_EV_MIN, estimateBaseExposure, lumaSamplesRgba8, lumaSamplesU16, percentile, xyToKelvin, type Percentiles } from '../../src/decode/exposure'

const samples = (fn: (t: number) => number, n = 4000): Percentiles => {
  const a = new Float32Array(n)
  for (let i = 0; i < n; i++) a[i] = fn(i / (n - 1))
  a.sort()
  return { sorted: a }
}

describe('estimateBaseExposure', () => {
  it('내장 JPEG 에 맞춘다: 기본 톤을 지난 중간 밝기가 같아진다', () => {
    // 장면 밝기 0..1, RAW 는 그것을 0.6 × 0.459 배로 어둡게 담았다
    const scene = (t: number): number => t * t
    const k = 0.6 * 0.459
    const head = Math.log2(1 / 0.459)
    const r = estimateBaseExposure({ raw: samples((t) => scene(t) * k), headroomEV: head, preview: samples(scene) })
    expect(r.source).toBe('preview')
    expect(r.whiteLevel).toBeCloseTo(Math.pow(2, r.baseExposure), 5)
    // 엔진이 그릴 값 = baseCurve(x · 2^ev, whiteLevel). 분위수 셋(30 · 50 · 70%)에 맞춘 값의 가운데를 쓰므로 중간에서 ±15% 안
    const mid = scene(0.5)
    const shown = baseCurve(mid * k * Math.pow(2, r.baseExposure), r.whiteLevel)
    expect(shown / mid).toBeGreaterThan(0.85)
    expect(shown / mid).toBeLessThan(1.15)
    // 물리적으로 정확한 값(여유 + 0.74)보다 조금 낮다 — 기본 톤이 중간을 밝히는 만큼
    expect(r.baseExposure).toBeGreaterThan(head + 0.3)
    expect(r.baseExposure).toBeLessThan(head + 0.74 + 0.05)
  })

  it('어둡게 찍은 사진은 어둡게 열린다(카메라가 보여 준 대로)', () => {
    const k = 0.459
    const head = Math.log2(1 / k)
    const normal = estimateBaseExposure({ raw: samples((t) => t * 0.5 * k), headroomEV: head, preview: samples((t) => t * 0.5) })
    const dark = estimateBaseExposure({ raw: samples((t) => t * 0.5 * k), headroomEV: head, preview: samples((t) => t * 0.25) })
    expect(dark.baseExposure).toBeLessThan(normal.baseExposure - 0.5)
  })

  it('미리보기가 없으면 DNG BaselineExposure, 그것도 없으면 여유 + 0.4', () => {
    const raw = samples((t) => t * 0.2)
    expect(estimateBaseExposure({ raw, headroomEV: 1.1, dngBaseline: 0.5 })).toMatchObject({ baseExposure: 1.6, source: 'dng' })
    expect(estimateBaseExposure({ raw, headroomEV: 1.1 })).toMatchObject({ baseExposure: 1.5, source: 'default' })
  })

  it('계약 범위(−1..+3 EV) 안', () => {
    const raw = samples((t) => t * 0.001)
    const bright = estimateBaseExposure({ raw, headroomEV: 2.5, preview: samples((t) => t) })
    expect(bright.baseExposure).toBeLessThanOrEqual(BASE_EV_MAX)
    const dim = estimateBaseExposure({ raw: samples((t) => t), headroomEV: 0, preview: samples((t) => t * 0.01) })
    expect(dim.baseExposure).toBeGreaterThanOrEqual(BASE_EV_MIN)
    expect(dim.whiteLevel).toBeGreaterThanOrEqual(1)
    const odd = estimateBaseExposure({ raw, headroomEV: NaN, dngBaseline: 99 })
    expect(Number.isFinite(odd.baseExposure)).toBe(true)
  })
})

describe('밝기 표본', () => {
  it('16비트 선형', () => {
    const d = new Uint16Array(300)
    for (let i = 0; i < 100; i++) d.fill(Math.round((i / 99) * 65535), i * 3, i * 3 + 3)
    const p = lumaSamplesU16(d, 3)
    expect(percentile(p, 0)).toBeCloseTo(0, 4)
    expect(percentile(p, 1)).toBeCloseTo(1, 4)
    expect(percentile(p, 0.5)).toBeCloseTo(0.5, 2)
    // 0점이 있는 버퍼: 0점 아래(음수)는 0, 65535 는 1
    const b = lumaSamplesU16(Uint16Array.from([0, 0, 0, 4096, 4096, 4096, 65535, 65535, 65535, 34815, 34815, 34815]), 3, 4096)
    expect(Array.from(b.sorted).map((v) => Math.round(v * 1000) / 1000)).toEqual([0, 0, 0.5, 1])
  })

  it('8비트 sRGB 는 선형으로 바꿔 잰다', () => {
    const d = new Uint8ClampedArray(4 * 10).fill(188)
    expect(percentile(lumaSamplesRgba8(d), 0.5)).toBeCloseTo(0.5, 1)
  })
})

describe('촬영 색온도', () => {
  it('xy → K', () => {
    expect(xyToKelvin(0.3127, 0.329)).toBeGreaterThan(6400)
    expect(xyToKelvin(0.3127, 0.329)).toBeLessThan(6600)
    expect(xyToKelvin(0.4476, 0.4074)).toBeGreaterThan(2750)
    expect(xyToKelvin(0.4476, 0.4074)).toBeLessThan(2950)
  })

  it('촬영 배율 = 낮빛 배율이면 6500K, 파랑 배율이 크면 낮은 색온도', () => {
    const rgbCam = [
      [1.65, -0.45, -0.2],
      [-0.18, 1.6, -0.42],
      [0.01, -0.44, 1.43],
    ]
    const day = [2.04, 0.94, 1.14]
    expect(asShotKelvin({ camMul: day, dayMul: day, rgbCam })).toBe(6500)
    const warm = asShotKelvin({ camMul: [1.36, 1, 2.12], dayMul: day, rgbCam })!
    expect(warm).toBeGreaterThan(2800)
    expect(warm).toBeLessThan(3600)
    const cool = asShotKelvin({ camMul: [2.6, 1, 0.95], dayMul: day, rgbCam })!
    expect(cool).toBeGreaterThan(7500)
  })

  it('배율이 없으면 undefined', () => {
    expect(asShotKelvin({ camMul: [0, 0, 0], dayMul: [1, 1, 1], rgbCam: [] })).toBeUndefined()
    expect(asShotKelvin({ camMul: [], dayMul: [], rgbCam: [] })).toBeUndefined()
  })
})
