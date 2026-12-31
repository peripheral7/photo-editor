// 가리기 계산 — 순수 TS(DOM 없음). 워커와 시험이 같이 쓴다.
//
// 화소 = 「보이는 값」 RGB 실수 0..255(감마 걸린 값). 8비트 원본은 그대로, 선형 원본은 pixels.ts 가 바꿔 준다.
// 길이 상수는 긴 변 6016 화소 사진 기준이고 unit(= 긴 변 / 6016 × 줄인 배율)을 곱해 쓴다.
import type { RedactColor, RedactMode } from '../core/types'

/** 길이 상수의 기준 긴 변 */
export const UNIT_EDGE = 6016

export interface Region {
  w: number
  h: number
  /** RGB, 길이 w*h*3 */
  data: Float32Array
}

/** 조각 안의 네모(화소, 끝은 포함하지 않음) */
export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}

export interface Filled {
  /** 새 화소 RGB(조각 크기) */
  rgb: Float32Array
  /** 섞는 비율 0..1(조각 크기). 0 인 곳은 원본 그대로 */
  alpha: Float32Array
  /** 구멍이 조각에서 차지하는 비율 */
  holeRatio: number
}

// ───────── 상수 ─────────

/** 번진 빛을 볼 범위: 네모 짧은 변의 이 배, GROW_MIN..GROW_MAX */
const GROW_K = 0.6
const GROW_MIN = 24
const GROW_MAX = 90
/** 네모 둘레를 이만큼 더 가린다 */
const PAD = 10
const PAD_AFTER = 4
/** 배경 밝기를 재는 고리 너비 */
const RING = 20
/** 빛 판정: 배경보다 이만큼(또는 이 비율만큼) 밝으면 번진 빛 */
const GLOW_ABS = 6
const GLOW_REL = 0.25
const LUM_SIGMA = 5
/** 번진 빛은 밖으로 갈수록 어두워진다 — 이만큼 다시 밝아지면 다른 불빛 */
const GLOW_RISE_ABS = 2
const GLOW_RISE_REL = 0.03
/** 막 보간을 푸는 작은 그림에서 구멍 짧은 변 */
const HOLE_PX = 28
const HOLE_SCALE_MIN = 0.08
const SOR_ITERS = 400
const SOR_W = 1.8
const FILL_SMOOTH = 2.5
const FILL_FEATHER = 8
const MODEL_FEATHER = 6
const NOISE_SIGMA_FILL = 8
const NOISE_SIGMA_MODEL = 3
/** 모델 그림을 이만큼 흐려 쓴다: 기준 화소 · 키운 배율의 배 */
const MODEL_SMOOTH = 2
const MODEL_SMOOTH_K = 1.2
const BAND_ABS = 6
const BAND_REL = 0.3
const BAND_MIN = 2000
/** 계산용으로 줄여 볼 화소 수 */
const WORK_PIXELS = 1_200_000
/** 노이즈 세기를 잴 창의 한 변 */
const STAT_EDGE = 1600
/** 메우기가 참고할 주변 */
const FILL_MARGIN_MIN = 120
const FILL_MARGIN_K = 0.8
/** 모델 조각 한 변 */
const MODEL_SIDE_MIN = 640
const MODEL_SIDE_K = 3.2
export const MODEL_SIZE = 512
const MODEL_GAMMA = 0.55
/** 조각 평균 밝기(0..1)가 이보다 어두우면 밝혀서 넣는다 */
const MODEL_DARK = 0.25
/** 구멍이 조각의 이 비율을 넘으면 뿌옇게 될 수 있다 */
export const WIDE_HOLE = 0.35
/** 흐림 세기: 네모 짧은 변의 BLUR_MIN..BLUR_MAX 배(세기 0 에서도 글자가 안 읽히는 바닥) */
const BLUR_MIN = 0.25
const BLUR_MAX = 0.6
const BLUR_FLOOR = 3
/** 모자이크 칸: 네모 짧은 변의 MOSAIC_MIN..MOSAIC_MAX 배(세기 0 에서도 글자가 안 읽히게 짧은 변에 다섯 칸까지) */
const MOSAIC_MIN = 0.2
const MOSAIC_MAX = 0.42
const MOSAIC_FLOOR = 4
const SOLID_RING = 12

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))

export const growOf = (bw: number, bh: number, unit: number): number => Math.round(clamp(GROW_K * Math.min(bw, bh), GROW_MIN * unit, GROW_MAX * unit))

export const blurSigma = (bw: number, bh: number, strength: number, unit: number): number =>
  Math.max(BLUR_FLOOR * unit, Math.min(bw, bh) * (BLUR_MIN + ((BLUR_MAX - BLUR_MIN) * clamp(strength, 0, 100)) / 100))

export const mosaicCell = (bw: number, bh: number, strength: number, unit: number): number =>
  Math.max(2, Math.round(Math.max(MOSAIC_FLOOR * unit, Math.min(bw, bh) * (MOSAIC_MIN + ((MOSAIC_MAX - MOSAIC_MIN) * clamp(strength, 0, 100)) / 100))))

/** 메우기 · 모델이 네모 밖으로 화소를 바꿀 수 있는 가장 먼 거리(번진 빛 + 둘레 + 경계 섞기) */
export const writeReach = (bw: number, bh: number, unit: number): number => growOf(bw, bh, unit) + Math.ceil((PAD_AFTER + 3 * Math.max(FILL_FEATHER, MODEL_FEATHER) + 4) * unit)

/**
 * 그 방식이 읽어야 할 조각(그림 화소, 끝 미포함). box = 가릴 네모(그림 화소), W · H = 그림 크기
 */
export function regionFor(mode: RedactMode, box: Box, W: number, H: number, unit: number, strength: number): Box {
  const bw = box.x1 - box.x0
  const bh = box.y1 - box.y0
  const cut = (m: number): Box => ({ x0: Math.max(0, Math.floor(box.x0 - m)), y0: Math.max(0, Math.floor(box.y0 - m)), x1: Math.min(W, Math.ceil(box.x1 + m)), y1: Math.min(H, Math.ceil(box.y1 + m)) })
  if (mode === 'mosaic') return cut(0)
  if (mode === 'solid') return cut((SOLID_RING + 2) * unit)
  if (mode === 'blur') return cut(3 * blurSigma(bw, bh, strength, unit) + 2)
  const grow = growOf(bw, bh, unit)
  if (mode === 'fill') return cut(Math.max(2 * grow, FILL_MARGIN_K * Math.max(bw, bh), FILL_MARGIN_MIN * unit))
  // 모델: 네모 가운데 정사각형(그림 밖으로 나가면 안으로 민다)
  const side = Math.round(Math.max(MODEL_SIDE_K * Math.max(bw, bh) + 4 * grow, MODEL_SIDE_MIN * unit))
  const sw = Math.min(W, side)
  const sh = Math.min(H, side)
  const x0 = Math.round(clamp((box.x0 + box.x1) / 2 - sw / 2, 0, W - sw))
  const y0 = Math.round(clamp((box.y0 + box.y1) / 2 - sh / 2, 0, H - sh))
  return { x0, y0, x1: x0 + sw, y1: y0 + sh }
}

// ───────── 도구 ─────────

/** 씨앗 있는 난수(mulberry32) */
export function rng(seed: number): () => number {
  let a = seed >>> 0 || 1
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function seedOf(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

/** 가우스 흐림(상자 세 번). ch = 채널 수. 새 배열을 돌려준다 */
export function gauss(src: Float32Array, w: number, h: number, ch: number, sigma: number): Float32Array {
  const out = src.slice()
  if (!(sigma > 0.3) || w < 2 || h < 2) return out
  // 상자 세 개의 반지름(Kovesi)
  const wi = Math.sqrt((12 * sigma * sigma) / 3 + 1)
  let lo = Math.floor(wi)
  if (lo % 2 === 0) lo--
  const m = Math.round((12 * sigma * sigma - 3 * lo * lo - 12 * lo - 9) / (-4 * lo - 4))
  const radii = [0, 1, 2].map((i) => Math.max(0, ((i < m ? lo : lo + 2) - 1) / 2))
  const row = w * ch
  // 상자 평균은 미끄러지는 합으로. 끝은 가장자리 값을 늘려 쓴다.
  // 가로는 양 끝을 덧댄 줄 하나로, 세로는 열마다 돌지 않고 줄 단위로 훑는다(큰 조각에서 메모리를 건너뛰지 않게)
  const from = new Float32Array(out.length)
  const acc = new Float64Array(row)
  for (const r of radii) {
    if (r < 1) continue
    const rh = Math.min(r, w - 1)
    const pad = rh * ch
    const line = new Float32Array(row + pad + pad + ch)
    const span = pad + pad + ch
    const ih = 1 / (2 * rh + 1)
    for (let y = 0; y < h; y++) {
      const o = y * row
      for (let i = 0; i < row; i++) line[pad + i] = out[o + i]
      for (let c = 0; c < ch; c++) {
        const first = out[o + c]
        const last = out[o + row - ch + c]
        for (let i = c; i < pad; i += ch) line[i] = first
        for (let i = pad + row + c; i < line.length; i += ch) line[i] = last
        let sum = first * (rh + 1)
        for (let i = 1; i <= rh; i++) sum += line[pad + i * ch + c]
        for (let i = c; i < row; i += ch) {
          out[o + i] = sum * ih
          sum += line[i + span] - line[i]
        }
      }
    }
    from.set(out)
    const rv = Math.min(r, h - 1)
    const iv = 1 / (2 * rv + 1)
    for (let k = 0; k < row; k++) acc[k] = from[k] * (rv + 1)
    for (let i = 1; i <= rv; i++) for (let k = 0, o = i * row; k < row; k++) acc[k] += from[o + k]
    for (let y = 0; y < h; y++) {
      const o = y * row
      const a = Math.min(h - 1, y + rv + 1) * row
      const b = Math.max(0, y - rv) * row
      for (let k = 0; k < row; k++) {
        out[o + k] = acc[k] * iv
        acc[k] += from[a + k] - from[b + k]
      }
    }
  }
  return out
}

/** 네모 모양으로 넓히기(반지름 r) */
export function dilate(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  r = Math.round(r)
  if (r < 1) return mask.slice()
  const tmp = new Uint8Array(w * h)
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    let last = -1e9
    const o = y * w
    for (let x = 0; x < w; x++) {
      if (mask[o + x]) last = x
      if (x - last <= r) tmp[o + x] = 1
    }
    last = 1e9
    for (let x = w - 1; x >= 0; x--) {
      if (mask[o + x]) last = x
      if (last - x <= r) tmp[o + x] = 1
    }
  }
  for (let x = 0; x < w; x++) {
    let last = -1e9
    for (let y = 0; y < h; y++) {
      if (tmp[y * w + x]) last = y
      if (y - last <= r) out[y * w + x] = 1
    }
    last = 1e9
    for (let y = h - 1; y >= 0; y--) {
      if (tmp[y * w + x]) last = y
      if (last - y <= r) out[y * w + x] = 1
    }
  }
  return out
}

const SAMPLE_MAX = 60000

/** 가운데 값(많으면 건너뛰며 고른다). 빈 목록은 0 */
export function median(values: ArrayLike<number>): number {
  const n = values.length
  if (n === 0) return 0
  const step = Math.max(1, Math.floor(n / SAMPLE_MAX))
  const a = new Float32Array(Math.ceil(n / step))
  for (let i = 0, j = 0; i < n; i += step, j++) a[j] = values[i]
  a.sort()
  return a[a.length >> 1]
}

/** 튀는 값에 덜 흔들리는 표준편차(MAD) */
export function madStd(values: ArrayLike<number>): number {
  const n = values.length
  if (n === 0) return 0
  const med = median(values)
  const step = Math.max(1, Math.floor(n / SAMPLE_MAX))
  const d = new Float32Array(Math.ceil(n / step))
  for (let i = 0, j = 0; i < n; i += step, j++) d[j] = Math.abs(values[i] - med)
  d.sort()
  return 1.4826 * d[d.length >> 1]
}

/** 넓이 평균으로 줄이기(정수 배 아니어도 됨). ch 채널 */
export function areaResize(src: Float32Array, sw: number, sh: number, ch: number, w: number, h: number): Float32Array {
  if (sw === w && sh === h) return src.slice()
  const fx = sw / w
  const fy = sh / h
  const tmp = new Float32Array(w * sh * ch)
  // 결과 칸마다 겹치는 원본 칸과 무게를 먼저 구해 두고 줄 단위로 훑는다
  const cell: number[] = []
  const from: number[] = []
  const weight: number[] = []
  for (let x = 0; x < w; x++) {
    const a = x * fx
    const b = Math.min(sw, (x + 1) * fx)
    const i0 = Math.floor(a)
    const i1 = Math.min(sw - 1, Math.ceil(b) - 1)
    const inv = 1 / (b - a)
    for (let i = i0; i <= i1; i++) {
      const wt = (Math.min(b, i + 1) - Math.max(a, i)) * inv
      if (wt <= 0) continue
      cell.push(x * ch)
      from.push(i * ch)
      weight.push(wt)
    }
  }
  const taps = weight.length
  for (let y = 0; y < sh; y++) {
    const s = y * sw * ch
    const d = y * w * ch
    for (let t = 0; t < taps; t++) {
      const si = s + from[t]
      const di = d + cell[t]
      const wt = weight[t]
      for (let c = 0; c < ch; c++) tmp[di + c] += src[si + c] * wt
    }
  }
  const out = new Float32Array(w * h * ch)
  for (let y = 0; y < h; y++) {
    const a = y * fy
    const b = Math.min(sh, (y + 1) * fy)
    const j0 = Math.floor(a)
    const j1 = Math.min(sh - 1, Math.ceil(b) - 1)
    const inv = 1 / (b - a)
    const d = y * w * ch
    for (let j = j0; j <= j1; j++) {
      const wt = (Math.min(b, j + 1) - Math.max(a, j)) * inv
      if (wt <= 0) continue
      const s = j * w * ch
      for (let k = 0; k < w * ch; k++) out[d + k] += tmp[s + k] * wt
    }
  }
  return out
}

/** 겹선형으로 크기 바꾸기(화소 가운데 기준). ch 채널 */
export function bilinear(src: Float32Array, sw: number, sh: number, ch: number, w: number, h: number): Float32Array {
  if (sw === w && sh === h) return src.slice()
  const out = new Float32Array(w * h * ch)
  const fx = sw / w
  const fy = sh / h
  // 가로 자리는 줄마다 같다
  const xa = new Int32Array(w)
  const xb = new Int32Array(w)
  const xt = new Float64Array(w)
  for (let x = 0; x < w; x++) {
    const u = clamp((x + 0.5) * fx - 0.5, 0, sw - 1)
    const x0 = Math.floor(u)
    xa[x] = x0 * ch
    xb[x] = Math.min(sw - 1, x0 + 1) * ch
    xt[x] = u - x0
  }
  for (let y = 0; y < h; y++) {
    const v = clamp((y + 0.5) * fy - 0.5, 0, sh - 1)
    const y0 = Math.floor(v)
    const y1 = Math.min(sh - 1, y0 + 1)
    const ty = v - y0
    const top = y0 * sw * ch
    const low = y1 * sw * ch
    for (let x = 0, o = y * w * ch; x < w; x++, o += ch) {
      const tx = xt[x]
      const a = top + xa[x]
      const b = top + xb[x]
      const c = low + xa[x]
      const d = low + xb[x]
      for (let k = 0; k < ch; k++) out[o + k] = (src[a + k] * (1 - tx) + src[b + k] * tx) * (1 - ty) + (src[c + k] * (1 - tx) + src[d + k] * tx) * ty
    }
  }
  return out
}

function lumOf(rgb: Float32Array, n: number): Float32Array {
  const l = new Float32Array(n)
  for (let i = 0, j = 0; i < n; i++, j += 3) l[i] = (rgb[j] + rgb[j + 1] + rgb[j + 2]) / 3
  return l
}

// ───────── 가릴 범위 찾기(네모 + 번진 빛) ─────────

interface Work {
  /** 조각을 줄인 배율(1 = 그대로) */
  k: number
  w: number
  h: number
  rgb: Float32Array
  /** 흐린 밝기 */
  lum: Float32Array
  /** 가릴 범위(네모 + 둘레 + 번진 빛) */
  mask: Uint8Array
  /** 못 믿는 곳: 가릴 범위 + 다른 네모 안 */
  hole: Uint8Array
}

/** 네모들을 줄인 판에 칠한다 */
function paint(out: Uint8Array, w: number, h: number, boxes: Box[], kx: number, ky: number): void {
  for (const b of boxes) {
    const x0 = clamp(Math.floor(b.x0 * kx), 0, w)
    const y0 = clamp(Math.floor(b.y0 * ky), 0, h)
    const x1 = clamp(Math.ceil(b.x1 * kx), x0, w)
    const y1 = clamp(Math.ceil(b.y1 * ky), y0, h)
    for (let y = y0; y < y1; y++) out.fill(1, y * w + x0, y * w + x1)
  }
}

/** 조각을 계산하기 좋은 크기로 줄이고 가릴 범위를 찾는다 */
function detect(reg: Region, box: Box, unit: number, avoid: Box[] = []): Work {
  const k = Math.min(1, Math.sqrt(WORK_PIXELS / (reg.w * reg.h)))
  const w = Math.max(2, Math.round(reg.w * k))
  const h = Math.max(2, Math.round(reg.h * k))
  const kx = w / reg.w
  const ky = h / reg.h
  const u = unit * k
  const rgb = k < 1 ? areaResize(reg.data, reg.w, reg.h, 3, w, h) : reg.data
  const lum = gauss(lumOf(rgb, w * h), w, h, 1, LUM_SIGMA * u)
  const bx = new Uint8Array(w * h)
  const x0 = clamp(Math.floor(box.x0 * kx), 0, w - 1)
  const y0 = clamp(Math.floor(box.y0 * ky), 0, h - 1)
  const x1 = clamp(Math.ceil(box.x1 * kx), x0 + 1, w)
  const y1 = clamp(Math.ceil(box.y1 * ky), y0 + 1, h)
  for (let y = y0; y < y1; y++) bx.fill(1, y * w + x0, y * w + x1)
  const grow = growOf(box.x1 - box.x0, box.y1 - box.y0, unit) * k
  const lim = dilate(bx, w, h, grow)
  const far = dilate(lim, w, h, Math.max(2, RING * u))
  const ringVals: number[] = []
  for (let i = 0; i < w * h; i++) if (far[i] && !lim[i]) ringVals.push(lum[i])
  const bg = ringVals.length > 0 ? median(ringVals) : median(lum)
  const base = dilate(bx, w, h, Math.max(2, PAD * u))
  // 다른 네모 안은 건드리지 않는다
  const other = new Uint8Array(w * h)
  paint(other, w, h, avoid, kx, ky)
  for (let i = 0; i < w * h; i++) if (bx[i]) other[i] = 0
  for (let i = 0; i < w * h; i++) if (other[i]) lim[i] = 0
  let mask: Uint8Array = base.slice()
  // 번진 빛: 가릴 곳에서 이어지고 배경보다 밝으며, 밖으로 갈수록 어두워지는 곳만. 다시 밝아지면 다른 불빛이라 멈춘다
  const th = bg + Math.max(GLOW_ABS, GLOW_REL * bg)
  const level = new Float32Array(w * h)
  const stack: number[] = []
  for (let i = 0; i < w * h; i++) {
    if (bx[i] && lum[i] > th) {
      level[i] = lum[i]
      stack.push(i)
    }
  }
  while (stack.length > 0) {
    const i = stack.pop() as number
    const lv = level[i]
    const top = lv + Math.max(GLOW_RISE_ABS, GLOW_RISE_REL * lv)
    const x = i % w
    const y = (i - x) / w
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy
      if (yy < 0 || yy >= h) continue
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx
        if (xx < 0 || xx >= w) continue
        const j = yy * w + xx
        if (bx[j] || !lim[j] || lum[j] <= th || lum[j] > top) continue
        const nl = Math.min(lv, lum[j])
        if (nl > level[j] + 0.5) {
          level[j] = nl
          mask[j] = 1
          stack.push(j)
        }
      }
    }
  }
  mask = dilate(mask, w, h, Math.max(1, PAD_AFTER * u))
  const hole = mask.slice()
  for (let i = 0; i < w * h; i++) {
    if (!other[i]) continue
    mask[i] = 0
    hole[i] = 1
  }
  return { k, w, h, rgb, lum, mask, hole }
}

// ───────── 막 보간 ─────────

/** 구멍(hole=1)을 가장자리 값이 안으로 부드럽게 이어지게 메운다(제자리). 8방향 평균을 SOR 로 푼다 */
export function membrane(rgb: Float32Array, w: number, h: number, hole: Uint8Array): void {
  let x0 = w
  let y0 = h
  let x1 = -1
  let y1 = -1
  const sum = [0, 0, 0]
  let cnt = 0
  const near = dilate(hole, w, h, 2)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (hole[i]) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      } else if (near[i]) {
        sum[0] += rgb[i * 3]
        sum[1] += rgb[i * 3 + 1]
        sum[2] += rgb[i * 3 + 2]
        cnt++
      }
    }
  }
  if (x1 < 0) return
  if (cnt === 0) {
    // 조각이 통째로 구멍 — 이을 가장자리가 없다
    cnt = 1
    for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) sum[c] += rgb[i * 3 + c] / (w * h)
  }
  for (let i = 0; i < w * h; i++) if (hole[i]) for (let c = 0; c < 3; c++) rgb[i * 3 + c] = sum[c] / cnt
  for (let it = 0; it < SOR_ITERS; it++) {
    for (let y = y0; y <= y1; y++) {
      const ya = Math.max(0, y - 1)
      const yb = Math.min(h - 1, y + 1)
      for (let x = x0; x <= x1; x++) {
        const i = y * w + x
        if (!hole[i]) continue
        const xa = Math.max(0, x - 1)
        const xb = Math.min(w - 1, x + 1)
        const ra = ya * w * 3
        const rm = y * w * 3
        const rb = yb * w * 3
        const ca = xa * 3
        const cm = x * 3
        const cb = xb * 3
        for (let c = 0; c < 3; c++) {
          const s = rgb[ra + ca + c] + rgb[ra + cm + c] + rgb[ra + cb + c] + rgb[rm + ca + c] + rgb[rm + cb + c] + rgb[rb + ca + c] + rgb[rb + cm + c] + rgb[rb + cb + c]
          const o = rm + cm + c
          rgb[o] += SOR_W * (s / 8 - rgb[o])
        }
      }
    }
  }
}

// ───────── 노이즈 ─────────

interface NoiseStats {
  /** 채널별 세기 */
  std: [number, number, number]
  /** 채널끼리 닮은 정도 0..1 */
  common: number
  /** 옆 화소와 닮은 정도 → 3칸 흐림 계수 */
  smooth: number
}

/**
 * 구멍 밖(같은 밝기 띠)의 잔결 세기를 잰다. full = 조각, work = 줄인 계산판, target = 메운 자리 밝기
 */
function noiseStats(reg: Region, work: Work, target: number, sigma: number): NoiseStats {
  // 구멍 둘레 창만 본다(큰 조각에서 느려지지 않게)
  let mx0 = work.w
  let my0 = work.h
  let mx1 = 0
  let my1 = 0
  for (let y = 0; y < work.h; y++)
    for (let x = 0; x < work.w; x++)
      if (work.mask[y * work.w + x]) {
        if (x < mx0) mx0 = x
        if (x > mx1) mx1 = x
        if (y < my0) my0 = y
        if (y > my1) my1 = y
      }
  const cx = ((mx0 + mx1 + 1) / 2 / work.w) * reg.w
  const cy = ((my0 + my1 + 1) / 2 / work.h) * reg.h
  const sw = Math.min(reg.w, STAT_EDGE)
  const sh = Math.min(reg.h, STAT_EDGE)
  const sx = Math.round(clamp(cx - sw / 2, 0, reg.w - sw))
  const sy = Math.round(clamp(cy - sh / 2, 0, reg.h - sh))
  const win = new Float32Array(sw * sh * 3)
  for (let y = 0; y < sh; y++) win.set(reg.data.subarray(((sy + y) * reg.w + sx) * 3, ((sy + y) * reg.w + sx + sw) * 3), y * sw * 3)
  const low = gauss(win, sw, sh, 3, sigma)
  const tol = Math.max(BAND_ABS, BAND_REL * target)
  const pick = (strict: boolean): number[] => {
    const idx: number[] = []
    for (let y = 0; y < sh; y++) {
      const wy = Math.min(work.h - 1, Math.floor(((sy + y + 0.5) / reg.h) * work.h))
      for (let x = 0; x < sw; x++) {
        const wi = wy * work.w + Math.min(work.w - 1, Math.floor(((sx + x + 0.5) / reg.w) * work.w))
        if (work.hole[wi]) continue
        if (strict && Math.abs(work.lum[wi] - target) >= tol) continue
        idx.push(y * sw + x)
      }
    }
    return idx
  }
  let idx = pick(true)
  if (idx.length < BAND_MIN) idx = pick(false)
  if (idx.length === 0) return { std: [0, 0, 0], common: 0, smooth: 0 }
  const step = Math.max(1, Math.floor(idx.length / SAMPLE_MAX))
  const n = Math.ceil(idx.length / step)
  const hp = [new Float32Array(n), new Float32Array(n), new Float32Array(n)]
  const right = new Float32Array(n)
  for (let j = 0, q = 0; j < idx.length; j += step, q++) {
    const i = idx[j]
    for (let c = 0; c < 3; c++) hp[c][q] = win[i * 3 + c] - low[i * 3 + c]
    const r = (i % sw) + 1 < sw ? i + 1 : i
    right[q] = win[r * 3 + 1] - low[r * 3 + 1]
  }
  const std: [number, number, number] = [madStd(hp[0]), madStd(hp[1]), madStd(hp[2])]
  // 닮은 정도는 튀는 값을 잘라 내고 잰다
  const cut = (v: number, s: number): number => clamp(v, -3 * s, 3 * s)
  const corr = (a: Float32Array, sa: number, b: Float32Array, sb: number): number => {
    if (!(sa > 0) || !(sb > 0)) return 0
    let ab = 0
    let aa = 0
    let bb = 0
    for (let i = 0; i < n; i++) {
      const x = cut(a[i], sa)
      const y = cut(b[i], sb)
      ab += x * y
      aa += x * x
      bb += y * y
    }
    return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0
  }
  const common = clamp((corr(hp[0], std[0], hp[1], std[1]) + corr(hp[1], std[1], hp[2], std[2]) + corr(hp[0], std[0], hp[2], std[2])) / 3, 0, 0.98)
  const r1 = clamp(corr(hp[1], std[1], right, std[1]), 0, 0.6)
  // [k, 1, k] 로 흐린 흰 노이즈의 옆 화소 상관 = 2k / (1 + 2k²)
  const smooth = r1 > 0.02 ? clamp((1 - Math.sqrt(Math.max(0, 1 - 2 * r1 * r1))) / (2 * r1), 0, 0.6) : 0
  return { std, common, smooth }
}

/** 주변과 같은 결의 노이즈 판(w*h*3, 세기 1) */
function noiseField(w: number, h: number, st: NoiseStats, seed: number): Float32Array {
  const rand = rng(seed)
  const g = (): number => {
    // 가우스 난수(Box–Muller)
    const u = Math.max(1e-7, rand())
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand())
  }
  const a = Math.sqrt(st.common)
  const b = Math.sqrt(1 - st.common)
  const out = new Float32Array(w * h * 3)
  for (let i = 0; i < w * h; i++) {
    const c = g() * a
    out[i * 3] = c + g() * b
    out[i * 3 + 1] = c + g() * b
    out[i * 3 + 2] = c + g() * b
  }
  const k = st.smooth
  if (k > 0.01) {
    const norm = 1 / (1 + 2 * k * k)
    const tmp = new Float32Array(out.length)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 3
        const l = (y * w + Math.max(0, x - 1)) * 3
        const r = (y * w + Math.min(w - 1, x + 1)) * 3
        for (let c = 0; c < 3; c++) tmp[o + c] = out[o + c] + k * (out[l + c] + out[r + c])
      }
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 3
        const u = (Math.max(0, y - 1) * w + x) * 3
        const d = (Math.min(h - 1, y + 1) * w + x) * 3
        for (let c = 0; c < 3; c++) out[o + c] = (tmp[o + c] + k * (tmp[u + c] + tmp[d + c])) * norm
      }
  }
  return out
}

/** 옮겨 심을 결 조각 한 변(기준 사진 화소) · 후보가 이보다 적으면 밝기 띠를 넓힌다(GRAIN_BANDS 배) · 조각에서 밝기가 비슷한 화소의 비율 */
const GRAIN_BLOCK = 48
/** 결로 보는 굵기(이보다 굵은 것은 바탕) */
const GRAIN_SIGMA = 12
const GRAIN_POOL_MIN = 12
const GRAIN_BANDS = [1, 2, 4, 1e6]
const GRAIN_VALID = 0.9
const GRAIN_CLIP = 3.5

/**
 * 주변의 진짜 결(잔결 = 그림 − 흐린 그림)을 조각조각 옮겨 심은 판(w*h*3). 굵기 · 색 얼룩이 주변과 같다.
 * 가릴 범위와 다른 네모는 빼고, 메운 자리와 밝기가 비슷한 곳에서만 가져온다. 가져올 곳이 없으면 null
 */
function grainFrom(reg: Region, work: Work, target: number, sigma: number, unit: number, seed: number): Float32Array | null {
  const { w, h } = reg
  const low = gauss(reg.data, w, h, 3, sigma)
  const tol = Math.max(BAND_ABS, BAND_REL * target)
  // 누적 판: 못 믿는 화소(가릴 범위 · 다른 네모) 수 · 밝기가 비슷한 화소 수 · 잔결 크기
  const W1 = w + 1
  const bad = new Float64Array(W1 * (h + 1))
  const cnt = new Float64Array(W1 * (h + 1))
  const eng = new Float64Array(W1 * (h + 1))
  const wx = new Int32Array(w)
  for (let x = 0; x < w; x++) wx[x] = Math.min(work.w - 1, Math.floor(((x + 0.5) / w) * work.w))
  const rowOf = (y: number): number => Math.min(work.h - 1, Math.floor(((y + 0.5) / h) * work.h)) * work.w
  // 못 믿는 화소 · 잔결 크기는 밝기 띠와 상관없다 → 한 번만
  const buildFixed = (): void => {
    for (let y = 0; y < h; y++) {
      const wy = rowOf(y)
      let rb = 0
      let re = 0
      for (let x = 0, i = y * w * 3 + 1, o = (y + 1) * W1 + 1; x < w; x++, i += 3, o++) {
        if (work.hole[wy + wx[x]]) rb++
        re += Math.abs(reg.data[i] - low[i])
        bad[o] = bad[o - W1] + rb
        eng[o] = eng[o - W1] + re
      }
    }
  }
  const buildBand = (band: number): void => {
    for (let y = 0; y < h; y++) {
      const wy = rowOf(y)
      let rc = 0
      for (let x = 0, o = (y + 1) * W1 + 1; x < w; x++, o++) {
        const wi = wy + wx[x]
        if (!work.hole[wi] && Math.abs(work.lum[wi] - target) < band) rc++
        cnt[o] = cnt[o - W1] + rc
      }
    }
  }
  const B = Math.max(8, Math.round(GRAIN_BLOCK * unit))
  if (w < B + 2 || h < B + 2) return null
  const sum = (a: Float64Array, x: number, y: number): number => a[(y + B) * W1 + x + B] - a[y * W1 + x + B] - a[(y + B) * W1 + x] + a[y * W1 + x]
  // 가져올 자리 후보: 못 믿는 화소가 없고 밝기가 비슷한 조각들. 모자라면 밝기 띠를 넓혀 간다
  let pool: { x: number; y: number; e: number }[] = []
  const step = Math.max(2, B >> 2)
  buildFixed()
  for (const wide of GRAIN_BANDS) {
    buildBand(tol * wide)
    pool = []
    for (let y = 0; y + B <= h; y += step) for (let x = 0; x + B <= w; x += step) if (sum(bad, x, y) === 0 && sum(cnt, x, y) >= GRAIN_VALID * B * B) pool.push({ x, y, e: sum(eng, x, y) })
    if (pool.length >= GRAIN_POOL_MIN) break
  }
  if (pool.length === 0) return null
  // 잔결이 유난히 센 조각(불빛 · 경계가 든 것)과 유난히 여린 조각은 뺀다
  pool.sort((p, q) => p.e - q.e)
  if (pool.length >= 10) pool = pool.slice(Math.floor(pool.length * 0.05), Math.ceil(pool.length * 0.45))
  // 남은 조각 안의 센 값(작은 불빛 · 창틀)은 잘라 낸다: 가운데 조각의 평균 크기 → 표준편차의 GRAIN_CLIP 배
  const lim = GRAIN_CLIP * 1.2533 * (pool[pool.length >> 1].e / (B * B)) + 1e-3
  // 가릴 범위의 테두리 네모
  let mx0 = w
  let my0 = h
  let mx1 = -1
  let my1 = -1
  for (let y = 0; y < work.h; y++)
    for (let x = 0; x < work.w; x++)
      if (work.mask[y * work.w + x]) {
        const fx = Math.floor((x / work.w) * w)
        const fy = Math.floor((y / work.h) * h)
        if (fx < mx0) mx0 = fx
        if (fx > mx1) mx1 = fx
        if (fy < my0) my0 = fy
        if (fy > my1) my1 = fy
      }
  if (mx1 < 0) return null
  mx0 = Math.max(0, mx0 - B)
  my0 = Math.max(0, my0 - B)
  mx1 = Math.min(w, mx1 + Math.ceil(w / work.w) + B)
  my1 = Math.min(h, my1 + Math.ceil(h / work.h) + B)
  const rand = rng(seed ^ 0x9e3779b9)
  const out = new Float32Array(w * h * 3)
  const wsq = new Float32Array(w * h)
  const win = new Float32Array(B)
  for (let i = 0; i < B; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / B)
  const half = Math.max(1, B >> 1)
  for (let by = my0 - half; by < my1; by += half) {
    for (let bx = mx0 - half; bx < mx1; bx += half) {
      const pick = pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))]
      for (let y = 0; y < B; y++) {
        const dy = by + y
        if (dy < 0 || dy >= h) continue
        for (let x = 0; x < B; x++) {
          const dx = bx + x
          if (dx < 0 || dx >= w) continue
          const k = win[x] * win[y]
          const si = ((pick.y + y) * w + pick.x + x) * 3
          const di = (dy * w + dx) * 3
          out[di] += k * clamp(reg.data[si] - low[si], -lim, lim)
          out[di + 1] += k * clamp(reg.data[si + 1] - low[si + 1], -lim, lim)
          out[di + 2] += k * clamp(reg.data[si + 2] - low[si + 2], -lim, lim)
          wsq[dy * w + dx] += k * k
        }
      }
    }
  }
  // 겹쳐 더해도 세기가 그대로이게
  for (let i = 0; i < w * h; i++) {
    const n = wsq[i] > 1e-6 ? 1 / Math.sqrt(wsq[i]) : 0
    out[i * 3] *= n
    out[i * 3 + 1] *= n
    out[i * 3 + 2] *= n
  }
  return out
}

/** 줄인 범위 → 조각 크기의 섞는 비율. 네모 안은 꼭 1 */
function alphaOf(work: Work, reg: Region, box: Box, feather: number, avoid: Box[] = []): Float32Array {
  const m = new Float32Array(work.w * work.h)
  for (let i = 0; i < m.length; i++) m[i] = work.mask[i]
  const soft = gauss(m, work.w, work.h, 1, Math.max(0.8, feather * work.k))
  const a = bilinear(soft, work.w, work.h, 1, reg.w, reg.h)
  for (let i = 0; i < a.length; i++) a[i] = a[i] < 0.004 ? 0 : Math.min(1, a[i] * 1.5)
  for (const b of avoid) for (let y = Math.max(0, Math.floor(b.y0)); y < Math.min(reg.h, Math.ceil(b.y1)); y++) a.fill(0, y * reg.w + Math.max(0, Math.floor(b.x0)), y * reg.w + Math.min(reg.w, Math.ceil(b.x1)))
  for (let y = Math.max(0, Math.floor(box.y0)); y < Math.min(reg.h, Math.ceil(box.y1)); y++) a.fill(1, y * reg.w + Math.max(0, Math.floor(box.x0)), y * reg.w + Math.min(reg.w, Math.ceil(box.x1)))
  return a
}

function holeRatio(work: Work): number {
  let n = 0
  for (let i = 0; i < work.mask.length; i++) n += work.mask[i]
  return n / work.mask.length
}

function maskMedianLum(rgb: Float32Array, reg: Region, work: Work): number {
  const vals: number[] = []
  const step = Math.max(1, Math.round(1 / work.k))
  for (let y = 0; y < reg.h; y += step) {
    const wy = Math.min(work.h - 1, Math.floor(((y + 0.5) / reg.h) * work.h))
    for (let x = 0; x < reg.w; x += step) {
      if (!work.mask[wy * work.w + Math.min(work.w - 1, Math.floor(((x + 0.5) / reg.w) * work.w))]) continue
      const i = (y * reg.w + x) * 3
      vals.push((rgb[i] + rgb[i + 1] + rgb[i + 2]) / 3)
    }
  }
  return median(vals)
}

// ───────── 방식들 ─────────

/** 메우기(모델 없음): 네모 + 번진 빛을 지우고 가장자리 값을 안으로 이은 뒤 주변의 결을 옮겨 심는다. avoid = 다른 가릴 네모(그 안은 쓰지도 건드리지도 않는다) */
export function fillPlain(reg: Region, box: Box, unit: number, seed: number, avoid: Box[] = []): Filled {
  const work = detect(reg, box, unit, avoid)
  // 구멍 짧은 변이 HOLE_PX 쯤 되게 더 줄여서 푼다(큰 모양만 잇는다)
  let mx0 = work.w
  let my0 = work.h
  let mx1 = 0
  let my1 = 0
  for (let y = 0; y < work.h; y++)
    for (let x = 0; x < work.w; x++)
      if (work.mask[y * work.w + x]) {
        if (x < mx0) mx0 = x
        if (x > mx1) mx1 = x
        if (y < my0) my0 = y
        if (y > my1) my1 = y
      }
  const hole = Math.min(mx1 - mx0, my1 - my0) + 1
  const s = clamp(HOLE_PX / Math.max(1, hole), HOLE_SCALE_MIN * Math.min(1, 1 / work.k), 1)
  const tw = Math.max(4, Math.round(work.w * s))
  const th = Math.max(4, Math.round(work.h * s))
  const tiny = areaResize(gauss(work.rgb, work.w, work.h, 3, s < 1 ? Math.max(0.5, 0.35 / s) : 0), work.w, work.h, 3, tw, th)
  const mf = new Float32Array(work.w * work.h)
  for (let i = 0; i < mf.length; i++) mf[i] = work.hole[i]
  const ma = areaResize(mf, work.w, work.h, 1, tw, th)
  const tm = new Uint8Array(tw * th)
  for (let i = 0; i < tm.length; i++) tm[i] = ma[i] > 0 ? 1 : 0
  membrane(tiny, tw, th, dilate(tm, tw, th, 1))
  const up = bilinear(tiny, tw, th, 3, reg.w, reg.h)
  const fill = gauss(up, reg.w, reg.h, 3, FILL_SMOOTH * unit)
  const target = maskMedianLum(fill, reg, work)
  const grain = grainFrom(reg, work, target, GRAIN_SIGMA * unit, unit, seed)
  if (grain) {
    for (let i = 0; i < fill.length; i++) fill[i] += grain[i]
  } else {
    // 가져올 주변이 없다 — 세기만 맞춘 노이즈
    const st = noiseStats(reg, work, target, NOISE_SIGMA_FILL * unit)
    const nz = noiseField(reg.w, reg.h, st, seed)
    for (let i = 0; i < reg.w * reg.h; i++) for (let c = 0; c < 3; c++) fill[i * 3 + c] += nz[i * 3 + c] * st.std[c]
  }
  return { rgb: fill, alpha: alphaOf(work, reg, box, FILL_FEATHER * unit, avoid), holeRatio: holeRatio(work) }
}

export interface ModelInput {
  /** [1,3,512,512] RGB 0..1 */
  image: Float32Array
  /** [1,1,512,512] 0/1 */
  mask: Float32Array
  gamma: number
  holeRatio: number
  /** modelFinish 에 그대로 넘긴다 */
  work: unknown
}

/** 모델에 넣을 자료: 조각을 512 로 줄이고, 어두우면 밝힌다 */
export function modelPrepare(reg: Region, box: Box, unit: number, avoid: Box[] = []): ModelInput {
  const work = detect(reg, box, unit, avoid)
  const S = MODEL_SIZE
  const small = areaResize(reg.data, reg.w, reg.h, 3, S, S)
  let mean = 0
  for (let i = 0; i < small.length; i++) mean += clamp(small[i] / 255, 0, 1)
  mean /= small.length
  const gamma = mean < MODEL_DARK ? MODEL_GAMMA : 1
  const image = new Float32Array(3 * S * S)
  for (let i = 0; i < S * S; i++) for (let c = 0; c < 3; c++) image[c * S * S + i] = clamp(small[i * 3 + c] / 255, 0, 1) ** gamma
  const mf = new Float32Array(work.w * work.h)
  for (let i = 0; i < mf.length; i++) mf[i] = work.hole[i]
  // 줄일 때는 넓이 평균, 키울 때는 겹선형 — 조금이라도 걸치면 구멍
  const ms = work.w >= S && work.h >= S ? areaResize(mf, work.w, work.h, 1, S, S) : bilinear(mf, work.w, work.h, 1, S, S)
  const m8 = new Uint8Array(S * S)
  for (let i = 0; i < m8.length; i++) m8[i] = ms[i] > 0 ? 1 : 0
  const md = dilate(m8, S, S, 1)
  const mask = new Float32Array(S * S)
  for (let i = 0; i < mask.length; i++) mask[i] = md[i]
  return { image, mask, gamma, holeRatio: holeRatio(work), work }
}

/** 모델 결과([3,512,512], 0..1 또는 0..255)를 조각 크기로 키워 큰 모양을 쓰고, 주변의 결을 옮겨 심는다 */
export function modelFinish(reg: Region, box: Box, unit: number, seed: number, input: ModelInput, output: Float32Array, avoid: Box[] = []): Filled {
  const work = input.work as Work
  const S = MODEL_SIZE
  let max = 0
  for (let i = 0; i < output.length; i += 97) if (output[i] > max) max = output[i]
  const div = max > 2 ? 255 : 1
  const inv = 1 / input.gamma
  const small = new Float32Array(S * S * 3)
  for (let i = 0; i < S * S; i++) for (let c = 0; c < 3; c++) small[i * 3 + c] = clamp(output[c * S * S + i] / div, 0, 1) ** inv * 255
  const up = bilinear(small, S, S, 3, reg.w, reg.h)
  // 모델 그림에서는 큰 모양만 쓴다(키울 때 생기는 점무늬를 뺀다). 결은 주변에서 옮겨 심는다
  const fill = gauss(up, reg.w, reg.h, 3, Math.max(MODEL_SMOOTH * unit, (MODEL_SMOOTH_K * Math.max(reg.w, reg.h)) / S))
  const grain = grainFrom(reg, work, maskMedianLum(fill, reg, work), GRAIN_SIGMA * unit, unit, seed)
  if (grain) {
    for (let i = 0; i < fill.length; i++) fill[i] += grain[i]
    return { rgb: fill, alpha: alphaOf(work, reg, box, MODEL_FEATHER * unit, avoid), holeRatio: input.holeRatio }
  }
  // 가져올 주변이 없다 — 모자란 만큼만 노이즈를 얹는다
  const sigma = NOISE_SIGMA_MODEL * unit
  const st = noiseStats(reg, work, maskMedianLum(fill, reg, work), sigma)
  // 메운 자리에 이미 있는 잔결
  const low = gauss(fill, reg.w, reg.h, 3, sigma)
  const have: number[][] = [[], [], []]
  const step = Math.max(1, Math.round(Math.sqrt((reg.w * reg.h) / 400000)))
  for (let y = 0; y < reg.h; y += step) {
    const wy = Math.min(work.h - 1, Math.floor(((y + 0.5) / reg.h) * work.h))
    for (let x = 0; x < reg.w; x += step) {
      if (!work.mask[wy * work.w + Math.min(work.w - 1, Math.floor(((x + 0.5) / reg.w) * work.w))]) continue
      const i = (y * reg.w + x) * 3
      for (let c = 0; c < 3; c++) have[c].push(fill[i + c] - low[i + c])
    }
  }
  const add = st.std.map((t, c) => Math.sqrt(Math.max(0, t * t - madStd(have[c]) ** 2)))
  const nz = noiseField(reg.w, reg.h, st, seed)
  for (let i = 0; i < reg.w * reg.h; i++) for (let c = 0; c < 3; c++) fill[i * 3 + c] += nz[i * 3 + c] * add[c]
  return { rgb: fill, alpha: alphaOf(work, reg, box, MODEL_FEATHER * unit, avoid), holeRatio: input.holeRatio }
}

function boxAlpha(reg: Region, box: Box): Float32Array {
  const a = new Float32Array(reg.w * reg.h)
  for (let y = Math.max(0, Math.floor(box.y0)); y < Math.min(reg.h, Math.ceil(box.y1)); y++) a.fill(1, y * reg.w + Math.max(0, Math.floor(box.x0)), y * reg.w + Math.min(reg.w, Math.ceil(box.x1)))
  return a
}

/** 믿는 화소 = 1(다른 네모 안은 0). 다른 네모가 없으면 null */
function trust(reg: Region, avoid: Box[]): Uint8Array | null {
  if (avoid.length === 0) return null
  const bad = new Uint8Array(reg.w * reg.h)
  paint(bad, reg.w, reg.h, avoid, 1, 1)
  const ok = new Uint8Array(reg.w * reg.h)
  let any = false
  for (let i = 0; i < ok.length; i++) {
    ok[i] = bad[i] ? 0 : 1
    if (bad[i]) any = true
  }
  return any ? ok : null
}

export function blurBox(reg: Region, box: Box, unit: number, strength: number, avoid: Box[] = []): Filled {
  const sigma = blurSigma(box.x1 - box.x0, box.y1 - box.y0, strength, unit)
  const ok = trust(reg, avoid)
  if (!ok) return { rgb: gauss(reg.data, reg.w, reg.h, 3, sigma), alpha: boxAlpha(reg, box), holeRatio: 0 }
  // 다른 네모 안의 값은 섞지 않는다(무게를 같이 흐려 나눈다)
  const n = reg.w * reg.h
  const src = new Float32Array(n * 3)
  const wt = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    if (!ok[i]) continue
    wt[i] = 1
    for (let c = 0; c < 3; c++) src[i * 3 + c] = reg.data[i * 3 + c]
  }
  const rgb = gauss(src, reg.w, reg.h, 3, sigma)
  const ws = gauss(wt, reg.w, reg.h, 1, sigma)
  const mean = trustedMean(reg, ok)
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) rgb[i * 3 + c] = ws[i] > 0.02 ? rgb[i * 3 + c] / ws[i] : mean[c]
  return { rgb, alpha: boxAlpha(reg, box), holeRatio: 0 }
}

function trustedMean(reg: Region, ok: Uint8Array | null): [number, number, number] {
  const sum = [0, 0, 0]
  let n = 0
  for (let i = 0; i < reg.w * reg.h; i++) {
    if (ok && !ok[i]) continue
    for (let c = 0; c < 3; c++) sum[c] += reg.data[i * 3 + c]
    n++
  }
  if (n === 0) return ok ? trustedMean(reg, null) : [0, 0, 0]
  return [sum[0] / n, sum[1] / n, sum[2] / n]
}

export function mosaicBox(reg: Region, box: Box, unit: number, strength: number, avoid: Box[] = []): Filled {
  const cell = mosaicCell(box.x1 - box.x0, box.y1 - box.y0, strength, unit)
  const ok = trust(reg, avoid)
  const mean = ok ? trustedMean(reg, ok) : [0, 0, 0]
  const rgb = reg.data.slice()
  const bx0 = Math.max(0, Math.floor(box.x0))
  const by0 = Math.max(0, Math.floor(box.y0))
  const bx1 = Math.min(reg.w, Math.ceil(box.x1))
  const by1 = Math.min(reg.h, Math.ceil(box.y1))
  for (let cy = by0; cy < by1; cy += cell) {
    const y1 = Math.min(by1, cy + cell)
    for (let cx = bx0; cx < bx1; cx += cell) {
      const x1 = Math.min(bx1, cx + cell)
      const sum = [0, 0, 0]
      let n = 0
      for (let y = cy; y < y1; y++)
        for (let x = cx; x < x1; x++) {
          if (ok && !ok[y * reg.w + x]) continue
          for (let c = 0; c < 3; c++) sum[c] += reg.data[(y * reg.w + x) * 3 + c]
          n++
        }
      for (let y = cy; y < y1; y++) for (let x = cx; x < x1; x++) for (let c = 0; c < 3; c++) rgb[(y * reg.w + x) * 3 + c] = n > 0 ? sum[c] / n : mean[c]
    }
  }
  return { rgb, alpha: boxAlpha(reg, box), holeRatio: 0 }
}

export function solidBox(reg: Region, box: Box, color: RedactColor, avoid: Box[] = []): Filled {
  let fill: [number, number, number] = color === 'white' ? [255, 255, 255] : [0, 0, 0]
  if (color === 'around') {
    // 네모 밖 테두리의 가운데 색(다른 네모 안은 빼고)
    const ok = trust(reg, avoid)
    const vals: number[][] = [[], [], []]
    for (let y = 0; y < reg.h; y++)
      for (let x = 0; x < reg.w; x++) {
        if (x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1) continue
        if (ok && !ok[y * reg.w + x]) continue
        for (let c = 0; c < 3; c++) vals[c].push(reg.data[(y * reg.w + x) * 3 + c])
      }
    if (vals[0].length > 0) fill = [median(vals[0]), median(vals[1]), median(vals[2])]
    else {
      const all = [0, 1, 2].map((c) => {
        let s = 0
        for (let i = 0; i < reg.w * reg.h; i++) s += reg.data[i * 3 + c]
        return s / (reg.w * reg.h)
      })
      fill = [all[0], all[1], all[2]]
    }
  }
  const rgb = new Float32Array(reg.w * reg.h * 3)
  for (let i = 0; i < reg.w * reg.h; i++) {
    rgb[i * 3] = fill[0]
    rgb[i * 3 + 1] = fill[1]
    rgb[i * 3 + 2] = fill[2]
  }
  return { rgb, alpha: boxAlpha(reg, box), holeRatio: 0 }
}
