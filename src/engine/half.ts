// 반정밀 실수(half float) 변환 — RGBA16F 텍스처에 올릴 자료
import { srgbToLinear } from '../core/color'

const f32 = new Float32Array(1)
const u32 = new Uint32Array(f32.buffer)

const HALF_MAX = 0x7bff
export const HALF_ONE = 0x3c00

/** float32 → half 비트 */
export function toHalf(v: number): number {
  f32[0] = v
  const x = u32[0]
  const sign = (x >>> 16) & 0x8000
  const e = (x >>> 23) & 0xff
  const man = x & 0x7fffff
  if (e === 255) return man ? 0 : sign | HALF_MAX
  const exp = e - 112
  if (exp >= 31) return sign | HALF_MAX
  if (exp <= 0) {
    if (exp < -10) return sign
    const m = (man | 0x800000) >> (1 - exp)
    return sign | ((m + 0x1000) >> 13)
  }
  const h = (exp << 10) + ((man + 0x1000) >> 13)
  return sign | (h > HALF_MAX ? HALF_MAX : h)
}

/** half 비트 → 수(시험용) */
export function fromHalf(h: number): number {
  const s = h & 0x8000 ? -1 : 1
  const e = (h >> 10) & 0x1f
  const m = h & 0x3ff
  if (e === 0) return s * m * 2 ** -24
  if (e === 31) return m ? NaN : s * Infinity
  return s * (1 + m / 1024) * 2 ** (e - 15)
}

export function floatsToHalf(src: Float32Array, out?: Uint16Array): Uint16Array {
  const dst = out ?? new Uint16Array(src.length)
  for (let i = 0; i < src.length; i++) dst[i] = toHalf(src[i])
  return dst
}

let lutLinear: Uint16Array | null = null
let lutGamma: Uint16Array | null = null
// 0점이 있는 선형 표(가장 최근 것 하나)
let lutBlack: { black: number; lut: Uint16Array } | null = null

/** 원본 화소의 0점(선형 16비트에만 뜻이 있다) */
export const blackOf = (px: { linear: boolean; black?: number }): number => {
  const b = px.linear ? px.black : 0
  return typeof b === 'number' && b > 0 && b < 65535 ? Math.round(b) : 0
}

/**
 * 16비트 정수(0..65535) → 선형 half 표. linear=false 면 sRGB 감마를 푼다.
 * black(선형일 때만) = 0 에 해당하는 저장 값 — 그 아래는 음수로 나온다(부호를 지킨 채 올린다)
 */
export function u16HalfLut(linear: boolean, black = 0): Uint16Array {
  if (linear && black > 0) {
    if (lutBlack && lutBlack.black === black) return lutBlack.lut
    const lut = new Uint16Array(65536)
    const k = 1 / (65535 - black)
    for (let i = 0; i < 65536; i++) lut[i] = toHalf((i - black) * k)
    lutBlack = { black, lut }
    return lut
  }
  if (linear && lutLinear) return lutLinear
  if (!linear && lutGamma) return lutGamma
  const lut = new Uint16Array(65536)
  for (let i = 0; i < 65536; i++) {
    const x = i / 65535
    lut[i] = toHalf(linear ? x : srgbToLinear(x))
  }
  if (linear) lutLinear = lut
  else lutGamma = lut
  return lut
}

/**
 * 16비트 RGB(3)/RGBA(4) 줄 묶음을 RGBA half 로. rows 줄만큼 dst 에 채운다
 */
export function u16RowsToHalf(src: Uint16Array, channels: 3 | 4, width: number, row0: number, rows: number, lut: Uint16Array, dst: Uint16Array): void {
  let s = row0 * width * channels
  let d = 0
  const n = width * rows
  if (channels === 3) {
    for (let i = 0; i < n; i++) {
      dst[d] = lut[src[s]]
      dst[d + 1] = lut[src[s + 1]]
      dst[d + 2] = lut[src[s + 2]]
      dst[d + 3] = HALF_ONE
      s += 3
      d += 4
    }
  } else {
    for (let i = 0; i < n; i++) {
      dst[d] = lut[src[s]]
      dst[d + 1] = lut[src[s + 1]]
      dst[d + 2] = lut[src[s + 2]]
      dst[d + 3] = HALF_ONE
      s += 4
      d += 4
    }
  }
}

type Pixels = Uint8Array | Uint8ClampedArray | Uint16Array

/** 넓이 평균으로 줄이기(텍스처 한계를 넘는 원본용). 같은 종류 배열을 돌려준다 */
export function boxDownscale<T extends Pixels>(src: T, w: number, h: number, ch: number, w2: number, h2: number): T {
  const out = (src instanceof Uint16Array ? new Uint16Array(w2 * h2 * ch) : new Uint8Array(w2 * h2 * ch)) as T
  const sx = w / w2
  const sy = h / h2
  // 열마다 모을 원본 구간
  const xa = new Int32Array(w2)
  const xb = new Int32Array(w2)
  for (let x = 0; x < w2; x++) {
    xa[x] = Math.floor(x * sx)
    xb[x] = Math.max(xa[x] + 1, Math.min(w, Math.floor((x + 1) * sx)))
  }
  for (let y = 0; y < h2; y++) {
    const y0 = Math.floor(y * sy)
    const y1 = Math.max(y0 + 1, Math.min(h, Math.floor((y + 1) * sy)))
    let o = y * w2 * ch
    for (let x = 0; x < w2; x++) {
      const x0 = xa[x]
      const x1 = xb[x]
      if (x1 - x0 === 1 && y1 - y0 === 1) {
        // 한 화소뿐이면 그대로 옮긴다
        const i = (y0 * w + x0) * ch
        for (let c = 0; c < ch; c++) out[o + c] = src[i + c]
      } else {
        const inv = 1 / ((x1 - x0) * (y1 - y0))
        for (let c = 0; c < ch; c++) {
          let acc = 0
          for (let yy = y0; yy < y1; yy++) {
            let i = (yy * w + x0) * ch + c
            for (let xx = x0; xx < x1; xx++) {
              acc += src[i]
              i += ch
            }
          }
          out[o + c] = Math.round(acc * inv)
        }
      }
      o += ch
    }
  }
  return out
}
