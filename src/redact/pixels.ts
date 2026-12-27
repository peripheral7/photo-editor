// 원본 화소 읽기 · 덮을 네모 만들기(화면 스레드). 계산은 「보이는 값」(감마 0..255)으로 하고 원본 저장 꼴로 되돌린다
import { srgbToLinear } from '../core/color'
import { orientedSize, orientedToSource } from '../core/geometry'
import type { DecodedImage, Geometry, RedactItem, SourcePatch } from '../core/types'
import type { Box } from './ops'

type Orient = Pick<Geometry, 'rotate90' | 'flipH' | 'flipV'>

/** 가릴 네모(방향 잡은 그림 0..1) → 원본 화소 네모 */
export function sourceBox(item: Pick<RedactItem, 'x' | 'y' | 'w' | 'h'>, geo: Orient, width: number, height: number): Box {
  const a = orientedToSource(geo, { x: item.x, y: item.y })
  const b = orientedToSource(geo, { x: item.x + item.w, y: item.y + item.h })
  const x0 = Math.max(0, Math.min(width - 1, Math.floor(Math.min(a.x, b.x) * width)))
  const y0 = Math.max(0, Math.min(height - 1, Math.floor(Math.min(a.y, b.y) * height)))
  const x1 = Math.max(x0 + 1, Math.min(width, Math.ceil(Math.max(a.x, b.x) * width)))
  const y1 = Math.max(y0 + 1, Math.min(height, Math.ceil(Math.max(a.y, b.y) * height)))
  return { x0, y0, x1, y1 }
}

/** 방향 잡은 그림 크기(화소) */
export const orientedPixels = (geo: Orient, width: number, height: number): { width: number; height: number } => orientedSize(geo, width, height)

/** 16비트 원본이면 실수 네모를 쓴다 */
export const isFloat = (img: DecodedImage): boolean => img.pixels.type === 'u16'

interface Codec {
  /** 선형 → 보이는 값 */
  enc(lin: number): number
  /** 보이는 값 → 선형 */
  dec(v: number): number
  /** 저장 값 → 선형(baseExposure 전) */
  lin: Float32Array
}

const codecs = new WeakMap<DecodedImage, Codec>()

function codecOf(img: DecodedImage): Codec {
  const hit = codecs.get(img)
  if (hit) return hit
  const px = img.pixels
  if (px.type !== 'u16') throw new Error('redact: 16비트 원본이 아니다')
  const black = px.linear && typeof px.black === 'number' && px.black > 0 && px.black < 65535 ? Math.round(px.black) : 0
  const lin = new Float32Array(65536)
  for (let i = 0; i < 65536; i++) lin[i] = px.linear ? (i - black) / (65535 - black) : srgbToLinear(i / 65535)
  const gain = px.linear ? 2 ** (img.baseExposure || 0) : 1
  const c: Codec = {
    lin,
    // sRGB 곡선(0 근처는 직선)을 음수 · 1 초과까지 늘려 쓴다 — 어두운 곳 노이즈가 한쪽으로 쏠리지 않게
    enc: (l) => {
      const v = l * gain
      return v <= 0.0031308 ? v * 12.92 * 255 : (1.055 * v ** (1 / 2.4) - 0.055) * 255
    },
    dec: (v) => {
      const t = v / 255
      return (t <= 0.04045 ? t / 12.92 : ((t + 0.055) / 1.055) ** 2.4) / gain
    },
  }
  codecs.set(img, c)
  return c
}

function canvasPixels(bitmap: ImageBitmap, r: Box, w: number, h: number): Uint8ClampedArray {
  const c = new OffscreenCanvas(w, h)
  const ctx = c.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('redact: 2d 캔버스를 못 만든다')
  ctx.imageSmoothingEnabled = w !== r.x1 - r.x0 || h !== r.y1 - r.y0
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0, 0, 0, w, h)
  return ctx.getImageData(0, 0, w, h).data
}

/** 줄인 조각 크기(f 배 줄임) */
export const shrunk = (r: Box, f: number): { w: number; h: number } => ({ w: Math.max(1, Math.floor((r.x1 - r.x0) / f)), h: Math.max(1, Math.floor((r.y1 - r.y0) / f)) })

const meets = (p: SourcePatch, r: Box): boolean => p.x < r.x1 && p.x + p.width > r.x0 && p.y < r.y1 && p.y + p.height > r.y0

/** 앞서 덮은 네모(prior) 가운데 이 조각에 걸치는 것 */
export const touching = <T extends { apply: SourcePatch }>(list: T[], r: Box): T[] => list.filter((c) => meets(c.apply, r))

/** 원본의 네모를 저장 꼴로 읽고, 앞서 덮은 네모들을 차례로 얹는다 */
export function readComposite(img: DecodedImage, r: Box, prior: SourcePatch[]): SourcePatch {
  const out = readSource(img, r)
  for (const p of prior) {
    if (!meets(p, r)) continue
    const x0 = Math.max(r.x0, p.x)
    const y0 = Math.max(r.y0, p.y)
    const x1 = Math.min(r.x1, p.x + p.width)
    const y1 = Math.min(r.y1, p.y + p.height)
    for (let y = y0; y < y1; y++) {
      const s = ((y - p.y) * p.width + (x0 - p.x)) * 4
      out.data.set(p.data.subarray(s, s + (x1 - x0) * 4), ((y - r.y0) * out.width + (x0 - r.x0)) * 4)
    }
  }
  return out
}

/**
 * 조각을 「보이는 값」 RGB 로 읽는다. f > 1 이면 f×f 칸 평균으로 줄여서.
 * prior = 앞서 덮은 네모들 — 걸치는 곳은 덮인 값으로 읽는다(쌓아서 계산)
 */
export function readRegion(img: DecodedImage, r: Box, f: number, prior: SourcePatch[] = []): Float32Array {
  const out = readOriginal(img, r, f)
  const { w, h } = shrunk(r, f)
  const used = { x0: r.x0, y0: r.y0, x1: r.x0 + w * f, y1: r.y0 + h * f }
  const codec = img.pixels.type === 'u16' ? codecOf(img) : null
  const inv = 1 / (f * f)
  for (const p of prior) {
    if (!meets(p, used)) continue
    // 걸치는 칸들을 통째로 다시 읽는다
    const cx0 = Math.max(0, Math.floor((p.x - r.x0) / f))
    const cy0 = Math.max(0, Math.floor((p.y - r.y0) / f))
    const cx1 = Math.min(w, Math.ceil((p.x + p.width - r.x0) / f))
    const cy1 = Math.min(h, Math.ceil((p.y + p.height - r.y0) / f))
    if (cx1 <= cx0 || cy1 <= cy0) continue
    const part = { x0: r.x0 + cx0 * f, y0: r.y0 + cy0 * f, x1: r.x0 + cx1 * f, y1: r.y0 + cy1 * f }
    const src = readComposite(img, part, prior)
    for (let y = cy0; y < cy1; y++)
      for (let x = cx0; x < cx1; x++) {
        let a0 = 0
        let a1 = 0
        let a2 = 0
        for (let dy = 0; dy < f; dy++) {
          let s = (((y - cy0) * f + dy) * src.width + (x - cx0) * f) * 4
          for (let dx = 0; dx < f; dx++, s += 4) {
            a0 += src.data[s]
            a1 += src.data[s + 1]
            a2 += src.data[s + 2]
          }
        }
        const o = (y * w + x) * 3
        out[o] = codec ? codec.enc(a0 * inv) : a0 * inv
        out[o + 1] = codec ? codec.enc(a1 * inv) : a1 * inv
        out[o + 2] = codec ? codec.enc(a2 * inv) : a2 * inv
      }
  }
  return out
}

function readOriginal(img: DecodedImage, r: Box, f: number): Float32Array {
  const { w, h } = shrunk(r, f)
  const out = new Float32Array(w * h * 3)
  const px = img.pixels
  if (px.type === 'bitmap') {
    const d = canvasPixels(px.bitmap, f > 1 ? { x0: r.x0, y0: r.y0, x1: r.x0 + w * f, y1: r.y0 + h * f } : r, w, h)
    for (let i = 0, j = 0; i < w * h; i++, j += 4) {
      out[i * 3] = d[j]
      out[i * 3 + 1] = d[j + 1]
      out[i * 3 + 2] = d[j + 2]
    }
    return out
  }
  const ch = px.type === 'u8' ? 4 : px.channels
  const codec = px.type === 'u16' ? codecOf(img) : null
  const inv = 1 / (f * f)
  const acc = [0, 0, 0]
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      acc[0] = acc[1] = acc[2] = 0
      for (let dy = 0; dy < f; dy++) {
        let s = ((r.y0 + y * f + dy) * img.width + r.x0 + x * f) * ch
        for (let dx = 0; dx < f; dx++, s += ch) {
          if (codec) {
            acc[0] += codec.lin[px.data[s]]
            acc[1] += codec.lin[px.data[s + 1]]
            acc[2] += codec.lin[px.data[s + 2]]
          } else {
            acc[0] += px.data[s]
            acc[1] += px.data[s + 1]
            acc[2] += px.data[s + 2]
          }
        }
      }
      const o = (y * w + x) * 3
      for (let c = 0; c < 3; c++) out[o + c] = codec ? codec.enc(acc[c] * inv) : acc[c] * inv
    }
  }
  return out
}

/** 원본의 네모를 저장 꼴 그대로(되돌릴 때 덮는다) */
export function readSource(img: DecodedImage, r: Box): SourcePatch {
  const w = r.x1 - r.x0
  const h = r.y1 - r.y0
  const px = img.pixels
  if (px.type === 'bitmap') return { x: r.x0, y: r.y0, width: w, height: h, data: canvasPixels(px.bitmap, r, w, h) }
  if (px.type === 'u8') {
    const data = new Uint8Array(w * h * 4)
    for (let y = 0; y < h; y++) data.set(px.data.subarray(((r.y0 + y) * img.width + r.x0) * 4, ((r.y0 + y) * img.width + r.x1) * 4), y * w * 4)
    return { x: r.x0, y: r.y0, width: w, height: h, data }
  }
  const { lin } = codecOf(img)
  const data = new Float32Array(w * h * 4)
  for (let y = 0; y < h; y++) {
    let s = ((r.y0 + y) * img.width + r.x0) * px.channels
    for (let x = 0, o = y * w * 4; x < w; x++, o += 4, s += px.channels) {
      data[o] = lin[px.data[s]]
      data[o + 1] = lin[px.data[s + 1]]
      data[o + 2] = lin[px.data[s + 2]]
      data[o + 3] = 1
    }
  }
  return { x: r.x0, y: r.y0, width: w, height: h, data }
}

export interface FillResult {
  /** 조각(줄인 크기)의 새 화소 RGB · 섞는 비율 */
  rgb: Float32Array
  alpha: Float32Array
  w: number
  h: number
}

/**
 * 계산 결과를 바탕과 섞어 덮을 네모를 만든다. 섞는 비율이 0 인 화소는 바탕 값 그대로.
 * r = 조각(원본 화소), f = 줄인 배율, box = 가릴 네모(원본 화소) — 그 안은 꼭 다 덮는다.
 * prior = 앞서 덮은 네모들(바탕 = 원본 + prior). keep = 다른 가릴 네모들 — 그 안은(내 네모 밖이면) 건드리지 않는다
 */
export function blendPatch(img: DecodedImage, r: Box, f: number, res: FillResult, box: Box, prior: SourcePatch[] = [], keep: Box[] = []): SourcePatch | null {
  // 바뀌는 범위
  let ax0 = res.w
  let ay0 = res.h
  let ax1 = -1
  let ay1 = -1
  for (let y = 0; y < res.h; y++)
    for (let x = 0; x < res.w; x++)
      if (res.alpha[y * res.w + x] > 0) {
        if (x < ax0) ax0 = x
        if (x > ax1) ax1 = x
        if (y < ay0) ay0 = y
        if (y > ay1) ay1 = y
      }
  if (ax1 < 0) return null
  const pad = f > 1 ? 1 : 0
  const b: Box = {
    x0: Math.max(r.x0, Math.min(box.x0, r.x0 + (ax0 - pad) * f)),
    y0: Math.max(r.y0, Math.min(box.y0, r.y0 + (ay0 - pad) * f)),
    x1: Math.min(r.x1, Math.max(box.x1, r.x0 + (ax1 + 1 + pad) * f)),
    y1: Math.min(r.y1, Math.max(box.y1, r.y0 + (ay1 + 1 + pad) * f)),
  }
  const patch = readComposite(img, b, prior)
  const { width: w, height: h, data } = patch
  const float = data instanceof Float32Array
  const codec = float ? codecOf(img) : null
  const rgb = [0, 0, 0]
  for (let y = 0; y < h; y++) {
    const gy = b.y0 + y
    for (let x = 0; x < w; x++) {
      const gx = b.x0 + x
      let a: number
      if (f === 1) {
        const i = (gy - r.y0) * res.w + (gx - r.x0)
        a = res.alpha[i]
        rgb[0] = res.rgb[i * 3]
        rgb[1] = res.rgb[i * 3 + 1]
        rgb[2] = res.rgb[i * 3 + 2]
      } else {
        // 줄인 결과를 겹선형으로 키운다
        const u = Math.min(res.w - 1, Math.max(0, (gx - r.x0 + 0.5) / f - 0.5))
        const v = Math.min(res.h - 1, Math.max(0, (gy - r.y0 + 0.5) / f - 0.5))
        const x0 = Math.floor(u)
        const y0 = Math.floor(v)
        const x1 = Math.min(res.w - 1, x0 + 1)
        const y1 = Math.min(res.h - 1, y0 + 1)
        const tx = u - x0
        const ty = v - y0
        const i00 = y0 * res.w + x0
        const i01 = y0 * res.w + x1
        const i10 = y1 * res.w + x0
        const i11 = y1 * res.w + x1
        const w00 = (1 - tx) * (1 - ty)
        const w01 = tx * (1 - ty)
        const w10 = (1 - tx) * ty
        const w11 = tx * ty
        a = res.alpha[i00] * w00 + res.alpha[i01] * w01 + res.alpha[i10] * w10 + res.alpha[i11] * w11
        for (let c = 0; c < 3; c++) rgb[c] = res.rgb[i00 * 3 + c] * w00 + res.rgb[i01 * 3 + c] * w01 + res.rgb[i10 * 3 + c] * w10 + res.rgb[i11 * 3 + c] * w11
      }
      if (gx >= box.x0 && gx < box.x1 && gy >= box.y0 && gy < box.y1) a = 1
      else if (keep.length > 0 && keep.some((k) => gx >= k.x0 && gx < k.x1 && gy >= k.y0 && gy < k.y1)) continue
      if (!(a > 0)) continue
      const o = (y * w + x) * 4
      if (codec) {
        for (let c = 0; c < 3; c++) {
          const v = a >= 1 ? rgb[c] : codec.enc(data[o + c]) * (1 - a) + rgb[c] * a
          data[o + c] = codec.dec(v)
        }
      } else {
        for (let c = 0; c < 3; c++) {
          const v = a >= 1 ? rgb[c] : data[o + c] * (1 - a) + rgb[c] * a
          data[o + c] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v)
        }
      }
    }
  }
  return patch
}
