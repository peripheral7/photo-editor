// 시험용 합성 그림 — 선형 sRGB RGB(AnalysisImage 모양). 난수는 씨앗 고정.
import { linearToSrgb, srgbToLinear, wbGains } from '../../src/core/color'
import type { AnalysisImage } from '../../src/core/types'

type Rgb = [number, number, number]

const rng = (seed: number): (() => number) => {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// 부드러운 값 노이즈(0..1)
function valueNoise(w: number, h: number, cell: number, seed: number): Float32Array {
  const r = rng(seed)
  const gw = Math.ceil(w / cell) + 2
  const gh = Math.ceil(h / cell) + 2
  const grid = new Float32Array(gw * gh)
  for (let i = 0; i < grid.length; i++) grid[i] = r()
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const fx = x / cell
      const fy = y / cell
      const ix = Math.floor(fx)
      const iy = Math.floor(fy)
      const tx = fx - ix
      const ty = fy - iy
      const sx = tx * tx * (3 - 2 * tx)
      const sy = ty * ty * (3 - 2 * ty)
      const a = grid[iy * gw + ix]
      const b = grid[iy * gw + ix + 1]
      const c = grid[(iy + 1) * gw + ix]
      const d = grid[(iy + 1) * gw + ix + 1]
      out[y * w + x] = a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy
    }
  return out
}

class Canvas {
  readonly data: Float32Array
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = new Float32Array(width * height * 3)
  }
  /** f 가 색을 돌려주면 칠한다. u · v 는 0..1 */
  paint(f: (u: number, v: number, x: number, y: number) => Rgb | null, alpha = 1): this {
    for (let y = 0; y < this.height; y++)
      for (let x = 0; x < this.width; x++) {
        const c = f((x + 0.5) / this.width, (y + 0.5) / this.height, x, y)
        if (!c) continue
        const o = (y * this.width + x) * 3
        for (let k = 0; k < 3; k++) this.data[o + k] += (c[k] - this.data[o + k]) * alpha
      }
    return this
  }
  rect(x0: number, y0: number, x1: number, y1: number, c: Rgb | ((u: number, v: number) => Rgb)): this {
    return this.paint((u, v) => (u >= x0 && u < x1 && v >= y0 && v < y1 ? (typeof c === 'function' ? c(u, v) : c) : null))
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, c: Rgb | ((d: number) => Rgb)): this {
    return this.paint((u, v) => {
      const d = ((u - cx) / rx) ** 2 + ((v - cy) / ry) ** 2
      return d <= 1 ? (typeof c === 'function' ? c(d) : c) : null
    })
  }
  /** 가장자리가 부드러운 빛 덩이를 더한다 */
  glow(cx: number, cy: number, r: number, c: Rgb, power = 2): this {
    const aspect = this.width / this.height
    for (let y = 0; y < this.height; y++)
      for (let x = 0; x < this.width; x++) {
        const u = (x + 0.5) / this.width
        const v = (y + 0.5) / this.height
        const d = Math.hypot((u - cx) * aspect, v - cy) / r
        const a = Math.exp(-Math.pow(d, power))
        if (a < 1e-4) continue
        const o = (y * this.width + x) * 3
        for (let k = 0; k < 3; k++) this.data[o + k] += c[k] * a
      }
    return this
  }
  /** 결(밝기 곱 노이즈) */
  texture(amount: number, cell: number, seed: number): this {
    const n = valueNoise(this.width, this.height, cell, seed)
    const r = rng(seed + 7)
    for (let i = 0; i < this.width * this.height; i++) {
      const m = 1 + (n[i] - 0.5) * 2 * amount + (r() - 0.5) * amount * 0.25
      for (let k = 0; k < 3; k++) this.data[i * 3 + k] *= m
    }
    return this
  }
  image(): AnalysisImage {
    return { width: this.width, height: this.height, data: this.data }
  }
}

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const gray = (v: number): Rgb => [v, v, v]

const W = 192
const H = 128

/** 잘 찍힌 낮 풍경: 하늘 · 구름 · 건물(무채색) · 길 · 풀 · 사람 · 색 있는 물건 */
export function goodScene(): AnalysisImage {
  const c = new Canvas(W, H)
  c.paint((_, v) => mix([0.16, 0.3, 0.62], [0.5, 0.6, 0.74], Math.min(1, v / 0.45)))
  const cloud = valueNoise(W, H, 26, 11)
  c.paint((_, v, x, y) => (v < 0.42 && cloud[y * W + x] > 0.58 ? gray(0.62 + 0.28 * Math.min(1, (cloud[y * W + x] - 0.58) * 6)) : null))
  // 먼 언덕
  c.paint((u, v) => (v > 0.4 + 0.03 * Math.sin(u * 9) && v < 0.52 ? [0.14, 0.17, 0.15] : null))
  // 풀
  c.paint((_, v) => (v >= 0.5 ? mix([0.1, 0.2, 0.05], [0.07, 0.15, 0.04], (v - 0.5) * 2) : null))
  // 길
  c.paint((u, v) => (v >= 0.78 + 0.08 * (u - 0.5) && v < 0.93 + 0.08 * (u - 0.5) ? gray(0.2) : null))
  c.paint((u, v) => (Math.abs(v - (0.855 + 0.08 * (u - 0.5))) < 0.008 && Math.floor(u * 12) % 2 === 0 ? gray(0.72) : null))
  // 건물
  c.rect(0.07, 0.24, 0.4, 0.74, (u) => gray(0.3 + 0.2 * ((u - 0.07) / 0.33)))
  c.rect(0.06, 0.2, 0.41, 0.25, gray(0.05))
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) c.rect(0.1 + i * 0.075, 0.3 + j * 0.13, 0.145 + i * 0.075, 0.38 + j * 0.13, i === 2 && j === 1 ? [0.75, 0.68, 0.55] : gray(0.006))
  c.rect(0.2, 0.62, 0.26, 0.74, [0.03, 0.016, 0.01])
  // 흰 차 · 파란 차 · 바퀴
  c.rect(0.52, 0.8, 0.66, 0.87, gray(0.78))
  c.rect(0.72, 0.84, 0.86, 0.91, [0.05, 0.12, 0.42])
  for (const x of [0.55, 0.63, 0.75, 0.83]) c.ellipse(x, x < 0.7 ? 0.875 : 0.915, 0.014, 0.02, gray(0.002))
  // 사람
  c.rect(0.455, 0.6, 0.5, 0.76, [0.5, 0.06, 0.05])
  c.ellipse(0.478, 0.57, 0.016, 0.03, [0.46, 0.29, 0.21])
  // 꽃 · 나무
  c.rect(0.58, 0.56, 0.7, 0.6, [0.62, 0.5, 0.08])
  c.ellipse(0.86, 0.5, 0.07, 0.14, [0.025, 0.06, 0.015])
  c.rect(0.853, 0.6, 0.867, 0.72, [0.06, 0.04, 0.025])
  // 그늘
  c.rect(0.4, 0.7, 0.47, 0.76, [0.004, 0.006, 0.004])
  c.texture(0.1, 5, 3)
  return clip(c.image())
}

/** 야경: 어두운 하늘 · 건물 윤곽 · 창 불빛 · 가로등(넘침) · 젖은 길 반사 */
export function nightScene(): AnalysisImage {
  const c = new Canvas(W, H)
  c.paint((_, v) => mix([0.004, 0.006, 0.016], [0.014, 0.012, 0.02], v))
  const r = rng(21)
  for (let b = 0; b < 7; b++) {
    const x0 = b * 0.145
    const top = 0.25 + r() * 0.3
    c.rect(x0, top, x0 + 0.13, 0.78, [0.008, 0.008, 0.011])
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 6; j++) if (r() < 0.3) c.rect(x0 + 0.015 + i * 0.028, top + 0.03 + j * 0.07, x0 + 0.033 + i * 0.028, top + 0.065 + j * 0.07, r() < 0.7 ? [0.7, 0.45, 0.16] : [0.35, 0.5, 0.6])
  }
  c.rect(0, 0.78, 1, 1, [0.012, 0.012, 0.016])
  for (const x of [0.18, 0.5, 0.82]) {
    c.glow(x, 0.62, 0.02, [3, 2.2, 1.1])
    c.glow(x, 0.62, 0.1, [0.12, 0.08, 0.035])
    c.glow(x, 0.9, 0.05, [0.1, 0.07, 0.03])
  }
  c.texture(0.15, 3, 9)
  return clip(c.image())
}

/** 인물: 얼굴 · 목 · 어깨가 넓은 영역, 뒤는 흐린 초록 · 회색 · 빛망울 */
export function portraitScene(): AnalysisImage {
  const c = new Canvas(W, H)
  const bg = valueNoise(W, H, 40, 5)
  c.paint((_u, _v, x, y) => mix([0.05, 0.09, 0.04], [0.3, 0.31, 0.3], bg[y * W + x]))
  for (const [x, y] of [[0.1, 0.2], [0.85, 0.15], [0.9, 0.5], [0.15, 0.6]]) c.glow(x, y, 0.05, [0.5, 0.52, 0.45])
  c.rect(0.16, 0.8, 0.84, 1, gray(0.7))
  c.rect(0.42, 0.62, 0.58, 0.84, [0.36, 0.22, 0.16])
  c.ellipse(0.5, 0.34, 0.2, 0.3, [0.012, 0.009, 0.007])
  c.ellipse(0.5, 0.42, 0.165, 0.27, (d) => mix([0.62, 0.42, 0.32], [0.3, 0.17, 0.12], d))
  c.ellipse(0.44, 0.38, 0.022, 0.014, gray(0.5))
  c.ellipse(0.56, 0.38, 0.022, 0.014, gray(0.5))
  c.ellipse(0.44, 0.38, 0.009, 0.012, gray(0.004))
  c.ellipse(0.56, 0.38, 0.009, 0.012, gray(0.004))
  c.ellipse(0.5, 0.55, 0.05, 0.016, [0.4, 0.1, 0.1])
  c.texture(0.05, 6, 4)
  return clip(c.image())
}

/** 역광: 밝은 창 앞의 어두운 사람 */
export function backlitScene(): AnalysisImage {
  const c = new Canvas(W, H)
  c.paint((_, v) => mix([0.9, 0.92, 0.98], [0.75, 0.78, 0.8], v))
  c.rect(0, 0.72, 1, 1, [0.05, 0.045, 0.04])
  c.rect(0, 0, 0.12, 1, [0.03, 0.03, 0.03])
  c.rect(0.88, 0, 1, 1, [0.03, 0.03, 0.03])
  c.ellipse(0.5, 0.4, 0.13, 0.2, [0.05, 0.032, 0.025])
  c.rect(0.3, 0.58, 0.7, 1, [0.03, 0.035, 0.05])
  c.texture(0.1, 5, 8)
  return clip(c.image())
}

/** 하이키: 눈밭과 흐린 하늘, 푸른 그늘, 어두운 나무 몇 그루 */
export function snowScene(): AnalysisImage {
  const c = new Canvas(W, H)
  const drift = valueNoise(W, H, 30, 13)
  c.paint((_, v, x, y) => (v < 0.4 ? gray(0.55 + 0.25 * v) : mix([0.86, 0.87, 0.9], [0.42, 0.47, 0.58], drift[y * W + x] * 0.7 + (v - 0.4) * 0.3)))
  for (const x of [0.2, 0.55, 0.8]) {
    c.rect(x, 0.26, x + 0.014, 0.5, [0.012, 0.01, 0.008])
    c.ellipse(x + 0.007, 0.26, 0.035, 0.09, [0.012, 0.022, 0.012])
  }
  c.texture(0.04, 8, 6)
  return clip(c.image())
}

/** 문서: 누런 종이에 검은 글줄, 한쪽이 어둡다 */
export function documentScene(): AnalysisImage {
  const c = new Canvas(W, H)
  c.paint((u, v) => {
    const shade = 0.42 - 0.14 * u - 0.06 * v
    return [shade * 1.08, shade, shade * 0.82]
  })
  for (let j = 0; j < 14; j++) c.paint((u, v) => (Math.abs(v - (0.1 + j * 0.06)) < 0.012 && u > 0.1 && u < 0.9 && Math.sin(u * 130 + j) > -0.3 ? [0.03, 0.03, 0.03] : null))
  c.texture(0.03, 6, 2)
  return clip(c.image())
}

// ───────── 변형 ─────────

const map = (img: AnalysisImage, f: (r: number, g: number, b: number) => Rgb): AnalysisImage => {
  const out = new Float32Array(img.data.length)
  for (let i = 0; i < img.width * img.height; i++) {
    const c = f(img.data[i * 3], img.data[i * 3 + 1], img.data[i * 3 + 2])
    out[i * 3] = c[0]
    out[i * 3 + 1] = c[1]
    out[i * 3 + 2] = c[2]
  }
  return { width: img.width, height: img.height, data: out }
}

/** 8비트 sRGB 원본처럼 0..1 로 자르고 256 단계로 */
export const clip = (img: AnalysisImage): AnalysisImage =>
  map(img, (r, g, b) => [r, g, b].map((v) => srgbToLinear(Math.round(linearToSrgb(Math.min(1, Math.max(0, v))) * 255) / 255)) as Rgb)

/** 노출 바꾸기(EV) — 8비트 원본처럼 잘린다 */
export const exposed = (img: AnalysisImage, ev: number): AnalysisImage => clip(map(img, (r, g, b) => [r * 2 ** ev, g * 2 ** ev, b * 2 ** ev]))

/** 색 치우침(wbGains 와 같은 배율) */
export const tinted = (img: AnalysisImage, temp: number, tint = 0): AnalysisImage => {
  const k = wbGains(temp, tint)
  return clip(map(img, (r, g, b) => [r * k[0], g * k[1], b * k[2]]))
}

/** 표시값을 가운데로 모아 대비를 낮춘다 */
export const flattened = (img: AnalysisImage, k = 0.42, center = 0.5): AnalysisImage =>
  clip(map(img, (r, g, b) => [r, g, b].map((v) => srgbToLinear(center + (linearToSrgb(v) - center) * k)) as Rgb))

/** 눈 오는 저녁: 대비가 낮고 전체가 어둡다. 불빛은 없다 */
export const duskScene = (): AnalysisImage => exposed(flattened(goodScene(), 0.55), -2.4)

/** 안개: 투과율 t, 대기광 a */
export const hazed = (img: AnalysisImage, t = 0.5, a = 0.85): AnalysisImage => clip(map(img, (r, g, b) => [r * t + a * (1 - t), g * t + a * (1 - t), b * t + a * (1 - t)]))

/** 색 빼기 */
export const desaturated = (img: AnalysisImage, k = 0.35): AnalysisImage =>
  clip(
    map(img, (r, g, b) => {
      const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
      return [y + (r - y) * k, y + (g - y) * k, y + (b - y) * k]
    }),
  )

/** 색 더하기 */
export const saturated = (img: AnalysisImage, k = 1.8): AnalysisImage => desaturated(img, k)

/** RAW 처럼: 선형 그대로(자르지 않음), 해와 구름이 1 을 넘는다 */
export function rawScene(ev = 0, white = 4): AnalysisImage {
  const base = goodScene()
  const c = new Canvas(base.width, base.height)
  c.data.set(base.data)
  c.glow(0.74, 0.14, 0.07, [3.6, 3.4, 3.0])
  c.glow(0.74, 0.14, 0.22, [0.5, 0.5, 0.48])
  return map(c.image(), (r, g, b) => [Math.min(white, r * 2 ** ev), Math.min(white, g * 2 ** ev), Math.min(white, b * 2 ** ev)])
}

/** 알려진 무채색 자리(goodScene 의 건물 벽 · 길)의 평균 색 */
export function neutralPatch(img: AnalysisImage): Rgb {
  const acc: Rgb = [0, 0, 0]
  let n = 0
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++) {
      const u = (x + 0.5) / img.width
      const v = (y + 0.5) / img.height
      const wall = u > 0.32 && u < 0.39 && v > 0.27 && v < 0.6
      const road = u > 0.05 && u < 0.45 && Math.abs(v - (0.9 + 0.08 * (u - 0.5))) < 0.02
      if (!wall && !road) continue
      for (let k = 0; k < 3; k++) acc[k] += img.data[(y * img.width + x) * 3 + k]
      n++
    }
  return [acc[0] / n, acc[1] / n, acc[2] / n]
}

/** 편집값의 화이트밸런스 · 노출만 선형으로 적용(엔진 식 그대로) */
export const applyLinear = (img: AnalysisImage, temp: number, tint: number, ev: number): AnalysisImage => {
  const k = wbGains(temp, tint)
  const e = 2 ** ev
  return map(img, (r, g, b) => [r * k[0] * e, g * k[1] * e, b * k[2] * e])
}
