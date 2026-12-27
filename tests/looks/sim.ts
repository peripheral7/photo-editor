// 시험용 어림 계산 — 엔진이 아니다. 계약서 파이프라인 순서를 화소 하나 기준으로 흉내 내
// 필터 값의 방향(색 · 밝기)이 맞는지, 필터끼리 겹치지 않는지만 본다.
// 빠진 것: 길잡이 판(지역 대비) · 잔결 · 선명 · 그레인 · 번짐
import { buildCurveLut, hslToRgb, linearToSrgb, luma, rgbToHsl, srgbToLinear, wbGains } from '../../src/core/color'
import { HUE_CENTERS, type GradeWheel, type ResolvedParams } from '../../src/core/types'

export interface SimImage {
  width: number
  height: number
  /** sRGB 감마 0..1, RGB */
  data: Float32Array
}

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x)
const smooth = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

// 색상 8칸 가중치(이웃 중심 사이를 곧게 나눔)
const bandWeights = (h: number, out: Float32Array): void => {
  out.fill(0)
  const n = HUE_CENTERS.length
  for (let i = 0; i < n; i++) {
    const a = HUE_CENTERS[i]
    const b = i === n - 1 ? 360 : HUE_CENTERS[i + 1]
    if (h >= a && h <= b) {
      const t = (h - a) / (b - a)
      out[i] = 1 - t
      out[(i + 1) % n] += t
      return
    }
  }
}

const tintOf = (w: GradeWheel): [number, number, number] => {
  const c = hslToRgb(w.h, 1, 0.5)
  const y = luma(c[0], c[1], c[2])
  const k = (w.s / 100) * 0.35
  return [(c[0] - y) * k, (c[1] - y) * k, (c[2] - y) * k]
}

const sCurve = (v: number, g: number): number => (v < 0.5 ? 0.5 * Math.pow(2 * v, g) : 1 - 0.5 * Math.pow(2 * (1 - v), g))

export function simulate(img: SimImage, p: ResolvedParams): SimImage {
  const { width, height, data } = img
  const out = new Float32Array(data.length)
  const gains = wbGains(p.wb.temp, p.wb.tint)
  const ev = Math.pow(2, p.light.exposure)
  const lutN = 1024
  const lut = buildCurveLut(p.curves, lutN)
  const curve = (ch: number, v: number): number => lut[ch * lutN + Math.round(clamp01(v) * (lutN - 1))]
  const w8 = new Float32Array(8)
  const gamma = Math.pow(2, (p.light.contrast / 100) * 0.8 + (p.presence.clarity / 100) * 0.15)
  const haze = (p.presence.dehaze / 100) * 0.08
  const g = p.grading
  const tS = tintOf(g.shadows)
  const tM = tintOf(g.midtones)
  const tH = tintOf(g.highlights)
  const tG = tintOf(g.global)
  const fx = p.effects

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3
      // 선형: 화이트밸런스 · 노출
      let r = srgbToLinear(data[i]) * gains[0] * ev
      let gg = srgbToLinear(data[i + 1]) * gains[1] * ev
      let b = srgbToLinear(data[i + 2]) * gains[2] * ev
      // 하이라이트 · 섀도(제 밝기로 가중)
      const d = linearToSrgb(luma(r, gg, b))
      const lift = Math.pow(2, (p.light.shadows / 100) * (1 - smooth(0, 0.5, d)) + (p.light.highlights / 100) * smooth(0.5, 1, d))
      r = (r * lift - haze) / (1 - haze)
      gg = (gg * lift - haze) / (1 - haze)
      b = (b * lift - haze) / (1 - haze)
      // 화면 값: 대비 · 화이트 · 블랙
      const c3 = [linearToSrgb(r), linearToSrgb(gg), linearToSrgb(b)]
      for (let ch = 0; ch < 3; ch++) {
        let v = sCurve(c3[ch], gamma)
        v += (p.light.whites / 100) * 0.12 * v * v * v
        v += (p.light.blacks / 100) * 0.12 * (1 - v) * (1 - v) * (1 - v)
        c3[ch] = curve(ch, v)
      }
      // 색상별
      let [h, s, l] = rgbToHsl(c3[0], c3[1], c3[2])
      bandWeights(h, w8)
      let dh = 0
      let ds = 0
      let dl = 0
      let dm = 0
      for (let k = 0; k < 8; k++) {
        dh += w8[k] * p.hsl.hue[k]
        ds += w8[k] * p.hsl.sat[k]
        dl += w8[k] * p.hsl.lum[k]
        dm += w8[k] * p.mono.mix[k]
      }
      h = (h + dh * 0.3 + 360) % 360
      const vib = (p.presence.vibrance / 100) * (1 - s)
      s = clamp01(s * (1 + ds / 100) * (1 + vib))
      l = clamp01(l + (dl / 100) * 0.25 * s)
      let rgb = hslToRgb(h, s, l)
      const yy = luma(rgb[0], rgb[1], rgb[2])
      const sat = 1 + p.presence.saturation / 100
      rgb = [yy + (rgb[0] - yy) * sat, yy + (rgb[1] - yy) * sat, yy + (rgb[2] - yy) * sat]
      // 흑백
      if (p.monoAmount > 0) {
        const gray = clamp01(yy * (1 + (dm / 100) * 0.6 * Math.min(1, s * 2)))
        rgb = [rgb[0] + (gray - rgb[0]) * p.monoAmount, rgb[1] + (gray - rgb[1]) * p.monoAmount, rgb[2] + (gray - rgb[2]) * p.monoAmount]
      }
      // 색 보정 3구간
      const L = clamp01(luma(rgb[0], rgb[1], rgb[2]))
      const mid = 0.5 + (g.balance / 100) * 0.25
      const wS = 1 - smooth(0, mid + 0.2, L)
      const wH = smooth(mid - 0.2, 1, L)
      const wM = Math.max(0, 1 - wS - wH)
      for (let ch = 0; ch < 3; ch++) {
        let v = rgb[ch] + tS[ch] * wS + tM[ch] * wM + tH[ch] * wH + tG[ch]
        v += (g.shadows.l * wS + g.midtones.l * wM + g.highlights.l * wH + g.global.l) * 0.002
        // 페이드
        v += (fx.fade / 100) * 0.2 * (1 - clamp01(v)) * (1 - clamp01(v))
        rgb[ch] = v
      }
      // 비네팅
      const nx = (x + 0.5) / width - 0.5
      const ny = (y + 0.5) / height - 0.5
      const rad = Math.sqrt(nx * nx + ny * ny) / 0.7071
      const vig = 1 + (fx.vignette / 100) * 0.7 * smooth(0.2 + (fx.vignetteMid / 100) * 0.4, 1.1, rad)
      out[i] = clamp01(rgb[0] * vig)
      out[i + 1] = clamp01(rgb[1] * vig)
      out[i + 2] = clamp01(rgb[2] * vig)
    }
  }
  return { width, height, data: out }
}

/** 색상 띠(밝기 3단) · 회색 계단 · 피부 · 하늘 · 풀 */
export function chart(width = 72, height = 48): SimImage {
  const data = new Float32Array(width * height * 3)
  const patches: [number, number, number][] = [
    [0.78, 0.6, 0.5],
    [0.9, 0.74, 0.64],
    [0.55, 0.38, 0.3],
    [0.35, 0.5, 0.8],
    [0.6, 0.72, 0.9],
    [0.2, 0.4, 0.18],
    [0.4, 0.6, 0.25],
    [0.85, 0.8, 0.3],
  ]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / (width - 1)
      const v = y / height
      let c: [number, number, number]
      if (v < 0.5) c = hslToRgb(u * 360, 0.65, 0.25 + Math.floor(v * 6) * 0.25)
      else if (v < 0.75) c = [u, u, u]
      else c = patches[Math.min(patches.length - 1, Math.floor(u * patches.length))]
      data.set(c, (y * width + x) * 3)
    }
  }
  return { width, height, data }
}

/** 두 그림의 화소 평균 차(0..1) */
export function meanDiff(a: SimImage, b: SimImage): number {
  let sum = 0
  for (let i = 0; i < a.data.length; i++) sum += Math.abs(a.data[i] - b.data[i])
  return sum / a.data.length
}

/** 평균 색(r g b) · 평균 채도 */
export function stats(img: SimImage): { r: number; g: number; b: number; luma: number; chroma: number } {
  let r = 0
  let g = 0
  let b = 0
  let chroma = 0
  const n = img.data.length / 3
  for (let i = 0; i < img.data.length; i += 3) {
    r += img.data[i]
    g += img.data[i + 1]
    b += img.data[i + 2]
    chroma += Math.max(img.data[i], img.data[i + 1], img.data[i + 2]) - Math.min(img.data[i], img.data[i + 1], img.data[i + 2])
  }
  return { r: r / n, g: g / n, b: b / n, luma: luma(r / n, g / n, b / n), chroma: chroma / n }
}
