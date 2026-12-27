// 엔진의 순수 계산 시험(브라우저 없이)
import { describe, expect, it } from 'vitest'
import { baseCurve, wbGains } from '../../src/core/color'
import { defaultParams } from '../../src/core/defaults'
import type { AnalysisImage, EditParams, ResolvedParams } from '../../src/core/types'
import { fragmentSource, V_ALL, V_BLOOM, V_COLOR, V_DETAIL, V_FX, V_LOCAL, V_LUT, V_TONE } from '../../src/engine/glsl/main'
import { boxBlur, buildGuides, minFilter, selfGuide } from '../../src/engine/guides'
import { boxDownscale, floatsToHalf, fromHalf, toHalf, u16HalfLut, u16RowsToHalf } from '../../src/engine/half'
import * as T from '../../src/engine/tuning'
import { beforeParams, buildCurveTable, buildHueLut, frameUniforms, paramUniforms, variantFor, wheelVector, type SourceInfo } from '../../src/engine/uniforms'

const resolve = (edit: (p: EditParams) => void = () => {}): ResolvedParams => {
  const p = defaultParams()
  edit(p)
  const { look: _l, curve, profile: _p, ...rest } = p
  void _l
  void _p
  return { ...rest, base: 'none', curves: [curve], monoAmount: p.mono.on ? 1 : 0, lutStrength: 0 }
}

const src: SourceInfo = { width: 6000, height: 4000, texW: 6000, texH: 4000, whiteLevel: 1, baseExposure: 0, srcScale: 1, guideAScale: 1, guideAW: 1500, guideAH: 1000, air: [1, 1, 1] }

describe('half float', () => {
  it('왕복 오차가 작다', () => {
    for (const v of [0, 1, 0.5, 0.18, 1e-4, 3.999, 16, 1000, -0.25, 6e-6]) {
      const back = fromHalf(toHalf(v))
      expect(Math.abs(back - v)).toBeLessThanOrEqual(Math.max(Math.abs(v) * 0.0006, 3e-8))
    }
    expect(toHalf(1)).toBe(0x3c00)
    expect(fromHalf(toHalf(1e9))).toBe(65504)
    expect(Array.from(floatsToHalf(new Float32Array([0, 1, 2])))).toEqual([0, 0x3c00, 0x4000])
  })
  it('16비트 표: 선형은 그대로, 감마는 선형으로', () => {
    const lin = u16HalfLut(true)
    const gam = u16HalfLut(false)
    expect(fromHalf(lin[65535])).toBeCloseTo(1, 3)
    expect(fromHalf(lin[32768])).toBeCloseTo(0.5, 3)
    expect(fromHalf(gam[32768])).toBeCloseTo(0.2140, 3)
    for (let i = 1; i < 65536; i += 257) expect(lin[i]).toBeGreaterThanOrEqual(lin[i - 1])
    const dst = new Uint16Array(8)
    u16RowsToHalf(new Uint16Array([65535, 0, 32768, 0, 65535, 0]), 3, 2, 0, 1, lin, dst)
    expect(fromHalf(dst[0])).toBeCloseTo(1, 3)
    expect(dst[3]).toBe(0x3c00)
    expect(fromHalf(dst[5])).toBeCloseTo(1, 3)
  })
  it('넓이 평균으로 줄이기', () => {
    const s = new Uint16Array(4 * 4 * 3).fill(1000)
    s[0] = 5000
    const d = boxDownscale(s, 4, 4, 3, 2, 2)
    expect(d.length).toBe(12)
    expect(d[0]).toBe(2000)
    expect(d[3]).toBe(1000)
  })
})

describe('기본 톤', () => {
  it('엔진의 상수가 core 의 baseCurve 와 같다', () => {
    const raw = (x: number): number => 1 / (1 + (T.BASE_M / x) ** T.BASE_C)
    for (const w of [1, 4, 8]) for (const x of [0.01, 0.18, 0.5, 1, 2, 3.9]) expect(Math.min(1, raw(x) / raw(w))).toBeCloseTo(baseCurve(x, w), 6)
    // 역: 화면 → 장면 → 화면
    const top = raw(T.NONE_WHITE)
    const inv = (y: number): number => T.BASE_M * (y / (1 - y)) ** (1 / T.BASE_C)
    for (const y of [0.01, 0.2, 0.5, 0.9, 0.999]) expect(raw(inv(y * top)) / top).toBeCloseTo(y, 6)
  })
  it('하이라이트 · 섀도: 주변 밝기의 순서가 뒤집히지 않는다', () => {
    // 셰이더 hsDelta 와 같은 식
    const delta = (L: number, hl: number, sh: number, white: number): number => {
      const yg = 0.18 * 2 ** L
      const t = Math.min(1, Math.max(0, (yg - white * T.HL_TOP_START) / (white - white * T.HL_TOP_START)))
      const top = t * t * (3 - 2 * t)
      let d = 0
      const r = Math.max(L - T.HL_START, 0)
      d += hl * (hl < 0 ? T.HL_DOWN * (1 - T.HL_TOP_KEEP * top) : T.HL_UP) * ((r * r) / (r + T.HL_SOFT))
      const q = Math.max(T.SH_START - L, 0)
      d += sh * (sh > 0 ? T.SH_UP : T.SH_DOWN) * ((q * q) / (q * q + T.SH_SOFT * T.SH_SOFT))
      return d
    }
    for (const [hl, sh] of [[-1, 0], [0, 1], [-1, 1], [1, -1], [-1.5, 1.2]])
      for (const white of [4, 16]) {
        let prev = -Infinity
        for (let L = -12; L <= Math.log2(white / 0.18); L += 0.02) {
          const v = L + delta(L, hl, sh, white)
          expect(v).toBeGreaterThan(prev - 1e-9)
          prev = v
        }
      }
    // 세기: 가장 어두운 곳은 +2..3 스톱, 화면 흰색(장면 4)은 −0.5..−1.5 스톱
    expect(delta(-10, 0, 1, 4)).toBeGreaterThan(2)
    expect(delta(-10, 0, 1, 4)).toBeLessThan(3)
    expect(delta(Math.log2(4 / 0.18), -1, 0, 4)).toBeLessThan(-0.5)
    expect(delta(Math.log2(4 / 0.18), -1, 0, 4)).toBeGreaterThan(-1.5)
    expect(delta(0, -1, 1, 4)).toBe(0)
  })
})

describe('길잡이 판', () => {
  it('상자 평균 · 최솟값', () => {
    const a = new Float32Array(25).fill(1)
    a[12] = 26
    const b = boxBlur(a, 5, 5, 2)
    expect(b[12]).toBeCloseTo(2, 5)
    expect(b[0]).toBeCloseTo(1 + 25 / 9, 4)
    const m = minFilter(a, 5, 5, 1)
    expect(m[12]).toBe(1)
    expect(Math.max(...m)).toBe(1)
  })
  it('평평한 곳은 평균, 센 경계는 그대로(띠가 안 생긴다)', () => {
    const w = 128
    const h = 64
    const L = new Float32Array(w * h)
    // 왼쪽 어두움(-4) · 오른쪽 밝음(+1), 각자 잔결 ±0.15
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) L[y * w + x] = (x < 64 ? -4 : 1) + (((x * 7 + y * 13) % 5) - 2) * 0.075
    const g = selfGuide(L, w, h, 5, T.WIDE_EDGE_VAR)
    const q = (x: number, y: number): number => g.a[y * w + x] * L[y * w + x] + g.b[y * w + x]
    // 경계에서 멀리: 잔결이 평균된다
    expect(g.a[32 * w + 20]).toBeLessThan(0.05)
    expect(Math.abs(q(20, 32) - -4)).toBeLessThan(0.08)
    expect(Math.abs(q(100, 32) - 1)).toBeLessThan(0.08)
    // 경계 바로 옆: 반대쪽 밝기가 새지 않는다
    for (const x of [60, 62, 63]) expect(Math.abs(q(x, 32) - -4)).toBeLessThan(0.35)
    for (const x of [64, 65, 67]) expect(Math.abs(q(x, 32) - 1)).toBeLessThan(0.35)
  })
  it('안개 판 · 대기광', () => {
    const w = 96
    const h = 64
    const data = new Float32Array(w * h * 3)
    // 위: 옅은 안개 색(대기광 0.8), 아래: 안개 없는 진한 초록
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 3
        const hazy = y < 32
        data[i] = hazy ? 0.78 : 0.05
        data[i + 1] = hazy ? 0.8 : 0.2
        data[i + 2] = hazy ? 0.82 : 0.03
      }
    const img: AnalysisImage = { width: w, height: h, data }
    const g = buildGuides(img)
    expect(g.air[1]).toBeGreaterThan(0.7)
    expect(g.air[1]).toBeLessThan(0.9)
    const dark = (x: number, y: number): number => {
      const i = (y * w + x) * 3
      const m = Math.min(data[i] / g.air[0], data[i + 1] / g.air[1], data[i + 2] / g.air[2], 1)
      return Math.min(m, g.haze[(y * w + x) * 4] * m + g.haze[(y * w + x) * 4 + 1])
    }
    expect(dark(48, 10)).toBeGreaterThan(0.85)
    expect(dark(48, 55)).toBeLessThan(0.1)
    // 경계 바로 옆도 제 쪽 값
    expect(dark(48, 30)).toBeGreaterThan(0.7)
    expect(dark(48, 33)).toBeLessThan(0.2)
    expect(g.tone.length).toBe(w * h * 4)
    for (const v of g.tone) expect(Number.isFinite(v)).toBe(true)
  })
})

describe('편집값 → 셰이더 값', () => {
  it('기본값은 아무것도 켜지 않는다', () => {
    const pu = paramUniforms(resolve(), src)
    expect(pu.u.uGain).toEqual([1, 1, 1])
    expect(pu.u.uCurveOn).toBe(0)
    expect(pu.u.uColorOn).toBe(0)
    expect(pu.u.uGradeOn).toBe(0)
    expect(pu.u.uUseGuideT).toBe(0)
    expect(pu.u.uUseGuideA).toBe(0)
    expect(pu.curve).toBeNull()
    expect(variantFor(pu, 1, 0)).toBe(0)
    for (const v of pu.hue) expect(v).toBe(0)
  })
  it('노출 · 화이트밸런스는 선형 배율', () => {
    const pu = paramUniforms(resolve((p) => { p.light.exposure = 1; p.wb.temp = 30 }), src)
    const g = wbGains(30, 0)
    const u = pu.u.uGain as number[]
    expect(u[0]).toBeCloseTo(g[0] * 2, 6)
    expect(u[2]).toBeCloseTo(g[2] * 2, 6)
    const raw = paramUniforms(resolve(), { ...src, baseExposure: 1.5, whiteLevel: 6 })
    expect(raw.u.uBaseGain).toBeCloseTo(2 ** 1.5, 6)
    expect(raw.u.uWhite).toBe(6)
  })
  it('쓰는 묶음만 변형에 들어간다', () => {
    const detail = paramUniforms(resolve((p) => { p.detail.sharpen = 40 }), src)
    expect(variantFor(detail, 1, 0)).toBe(V_DETAIL)
    expect(variantFor(detail, 0.2, 0)).toBe(0)
    const bloom = paramUniforms(resolve((p) => { p.effects.glow = 10 }), src)
    expect(variantFor(bloom, 1, 0)).toBe(V_BLOOM)
    expect(variantFor(bloom, 1, 1)).toBe(0)
    const lut = paramUniforms({ ...resolve(), lutStrength: 1 }, src, { hasLut: true, lutSize: 33 })
    expect(variantFor(lut, 1, 0)).toBe(V_LUT)
    expect(paramUniforms({ ...resolve(), lutStrength: 1 }, src).wantLut).toBe(false)
    const m = defaultParams()
    m.masks = [{ id: 'a', type: 'radial', on: true, invert: false, x0: 0.5, y0: 0.5, x1: 0, y1: 0, rx: 0.2, ry: 0.2, angle: 0, feather: 50, adj: { exposure: 1, contrast: 0, highlights: 0, shadows: 30, temp: 0, tint: 0, saturation: 0, clarity: 0 } }]
    const local = paramUniforms(resolve((p) => { p.masks = m.masks }), src)
    expect(variantFor(local, 1, 0)).toBe(V_LOCAL | V_TONE)
    expect(local.u.uUseGuideT).toBe(1)
    expect((local.u.uMaskAdjB as Float32Array)[0]).toBeCloseTo(1, 6)
    // 꺼 둔 부분 보정은 겹쳐 보기 때만 들어간다
    m.masks[0].on = false
    expect(paramUniforms(resolve((p) => { p.masks = m.masks }), src).wantLocal).toBe(false)
    const ov = paramUniforms(resolve((p) => { p.masks = m.masks }), src, { overlayId: 'a' })
    expect(ov.wantLocal).toBe(true)
    expect((ov.u.uMaskAdjB as Float32Array)[0]).toBe(0)
  })
  it('지역 톤 · 색 · 효과도 쓸 때만 들어간다', () => {
    expect(variantFor(paramUniforms(resolve((p) => { p.light.shadows = 30 }), src), 1, 0)).toBe(V_TONE)
    expect(variantFor(paramUniforms(resolve((p) => { p.presence.texture = 30 }), src), 1, 0)).toBe(V_TONE)
    expect(variantFor(paramUniforms(resolve((p) => { p.presence.vibrance = 30 }), src), 1, 0)).toBe(V_COLOR)
    expect(variantFor(paramUniforms(resolve((p) => { p.mono.on = true }), src), 1, 0)).toBe(V_COLOR)
    expect(variantFor(paramUniforms(resolve((p) => { p.effects.grain = 30 }), src), 1, 0)).toBe(V_FX)
    expect(variantFor(paramUniforms(resolve((p) => { p.light.contrast = 30; p.light.whites = 10; p.effects.fade = 10 }), src), 1, 0)).toBe(0)
    // 작은 미리보기는 한 벌, 번짐용 패스에는 효과가 안 들어간다
    expect(variantFor(paramUniforms(resolve(), src), 0.1, 0, true)).toBe(V_TONE | V_COLOR | V_FX)
    expect(variantFor(paramUniforms(resolve((p) => { p.effects.glow = 10; p.effects.grain = 10 }), src), 0.1, 1, true)).toBe(V_TONE | V_COLOR)
  })
  it('모든 변형의 셰이더 글이 만들어진다', () => {
    for (let v = 0; v <= V_ALL; v++) {
      const s = fragmentSource(v)
      expect(s.startsWith('#version 300 es')).toBe(true)
      expect(s.includes('#define DETAIL')).toBe(!!(v & V_DETAIL))
      expect(s.includes('vec3 applyLut(')).toBe(!!(v & V_LUT))
      expect(s).not.toMatch(/NaN|undefined|Infinity/)
    }
  })
  it('색상 표: 칸 중심은 그 칸 값, 사이는 부드럽게', () => {
    const hsl = { hue: [0, 0, 0, 0, 0, 0, 0, 0], sat: [0, 0, 0, 50, 0, -100, 0, 0], lum: [0, 0, 0, 0, 0, 0, 0, 0] }
    const lut = buildHueLut(hsl, [100, 0, 0, 0, 0, 0, 0, 0])
    const at = (deg: number, ch: number): number => lut[Math.floor((deg / 360) * T.HUE_LUT_SIZE) * 4 + ch]
    expect(at(120.5, 1)).toBeCloseTo(0.5, 2)
    expect(at(240.5, 1)).toBeCloseTo(-1, 2)
    expect(at(60.5, 1)).toBeCloseTo(0, 2)
    expect(at(180, 1)).toBeLessThan(0.05)
    expect(at(210, 1)).toBeCloseTo(-0.5, 1)
    expect(at(0.5, 3)).toBeCloseTo(1, 2)
    expect(at(359.5, 3)).toBeGreaterThan(0.95)
    for (let i = 1; i < T.HUE_LUT_SIZE; i++) expect(Math.abs(lut[i * 4 + 1] - lut[(i - 1) * 4 + 1])).toBeLessThan(0.06)
  })
  it('곡선 표는 항등과의 차이', () => {
    expect(buildCurveTable(resolve().curves)).toBeNull()
    const t = buildCurveTable([{ rgb: [[0, 0], [0.5, 0.7], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0.1], [1, 1]] }]) as Float32Array
    const mid = Math.round((T.CURVE_SIZE - 1) / 2)
    expect(t[mid * 4]).toBeCloseTo(0.2, 2)
    expect(t[0]).toBeCloseTo(0, 5)
    expect(t[2]).toBeCloseTo(0.1, 5)
  })
  it('색 보정 바퀴 → 색 벡터', () => {
    expect(wheelVector({ h: 0, s: 0, l: 50 })).toEqual([0, 0, 0.5])
    const red = wheelVector({ h: 0, s: 100, l: 0 })
    const blue = wheelVector({ h: 240, s: 100, l: 0 })
    expect(Math.hypot(red[0], red[1])).toBeCloseTo(T.GRADE_CHROMA, 5)
    expect(red[0]).toBeGreaterThan(0)
    expect(blue[1]).toBeLessThan(0)
  })
  it('그릴 곳: 밉 단계 · 알갱이 크기', () => {
    const p = resolve()
    const fit = frameUniforms(p, src, { targetW: 1500, targetH: 1000, originX: 0, originY: 0, outW: 1500, outH: 1000, scale: 0.25, flipY: true, premul: true, outMode: 0 })
    expect(fit.uLod).toBeCloseTo(2 + T.LOD_BIAS, 5)
    const full = frameUniforms(p, src, { targetW: 2048, targetH: 2048, originX: 2048, originY: 0, outW: 6000, outH: 4000, scale: 1, flipY: false, premul: false, outMode: 0 })
    expect(full.uLod).toBe(0)
    expect(Array.from(full.uDitherOrigin as Int32Array)).toEqual([2048, 0])
    // 알갱이 한 칸의 화소 수는 그리는 크기에 비례한다(화면과 내보낸 결과가 같아 보이게)
    expect((full.uGrain as number[])[1] / (fit.uGrain as number[])[1]).toBeCloseTo(4, 5)
    expect((full.uGrain as number[])[1]).toBeGreaterThan(2)
  })
  it('보정 전 값은 기하와 기본 톤만 남긴다', () => {
    const p = resolve((e) => { e.light.exposure = 2; e.geometry.rotate90 = 1; e.effects.grain = 50 })
    const b = beforeParams({ ...p, base: 'standard' })
    expect(b.geometry.rotate90).toBe(1)
    expect(b.base).toBe('standard')
    expect(b.light.exposure).toBe(0)
    expect(b.effects.grain).toBe(0)
    expect(variantFor(paramUniforms(b, src), 1, 0)).toBe(0)
  })
})
