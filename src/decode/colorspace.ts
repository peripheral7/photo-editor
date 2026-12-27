// 색 공간 바꾸기 — 다른 원색(Display P3 · Adobe RGB · BT.2020 …) · 다른 감마를 sRGB 로(순수 계산)
import { linearToSrgb, srgbToLinear } from '../core/color'

/** 3×3, 줄 우선 */
export type Mat3 = [number, number, number, number, number, number, number, number, number]

const mul = (a: Mat3, b: Mat3): Mat3 => {
  const o = new Array<number>(9)
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]
  return o as Mat3
}

const invert = (m: Mat3): Mat3 => {
  const [a, b, c, d, e, f, g, h, i] = m
  const A = e * i - f * h
  const B = -(d * i - f * g)
  const C = d * h - e * g
  const det = a * A + b * B + c * C
  const k = 1 / det
  return [A * k, (c * h - b * i) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, (c * d - a * f) * k, C * k, (b * g - a * h) * k, (a * e - b * d) * k]
}

/** 원색 · 흰색 색도 → RGB→XYZ */
export function primariesMatrix(xr: number, yr: number, xg: number, yg: number, xb: number, yb: number, xw: number, yw: number): Mat3 {
  const col = (x: number, y: number): [number, number, number] => [x / y, 1, (1 - x - y) / y]
  const r = col(xr, yr)
  const g = col(xg, yg)
  const b = col(xb, yb)
  const w = col(xw, yw)
  const s = invert([r[0], g[0], b[0], r[1], g[1], b[1], r[2], g[2], b[2]])
  const sr = s[0] * w[0] + s[1] * w[1] + s[2] * w[2]
  const sg = s[3] * w[0] + s[4] * w[1] + s[5] * w[2]
  const sb = s[6] * w[0] + s[7] * w[1] + s[8] * w[2]
  return [r[0] * sr, g[0] * sg, b[0] * sb, r[1] * sr, g[1] * sg, b[1] * sb, r[2] * sr, g[2] * sg, b[2] * sb]
}

const D65: [number, number] = [0.3127, 0.329]
const SRGB_XYZ = primariesMatrix(0.64, 0.33, 0.3, 0.6, 0.15, 0.06, D65[0], D65[1])
const XYZ_SRGB = invert(SRGB_XYZ)
// D50(ICC 기준 흰색) → D65, 브래드퍼드
const D50_TO_D65: Mat3 = [0.9555766, -0.0230393, 0.0631636, -0.0282895, 1.0099416, 0.0210077, 0.0122982, -0.020483, 1.3299098]

/** 전달 함수: 부호값(0..1) → 선형 */
export type Transfer =
  | { kind: 'srgb' }
  | { kind: 'linear' }
  | { kind: 'gamma'; gamma: number }
  | { kind: 'pq' }
  | { kind: 'hlg' }
  | { kind: 'table'; table: Float32Array }
  | { kind: 'para'; g: number; a: number; b: number; c: number; d: number; e: number; f: number }

/** HDR 기준 흰색(선형). PQ 는 203nit / 10000nit, HLG 는 75% 신호의 장면 빛 */
const PQ_WHITE = 203 / 10000
const HLG_WHITE = 0.265

function pqToLinear(v: number): number {
  const m1 = 2610 / 16384
  const m2 = (2523 / 4096) * 128
  const c1 = 3424 / 4096
  const c2 = (2413 / 4096) * 32
  const c3 = (2392 / 4096) * 32
  const p = Math.pow(Math.max(v, 0), 1 / m2)
  return Math.pow(Math.max(p - c1, 0) / (c2 - c3 * p), 1 / m1)
}

function hlgToLinear(v: number): number {
  const a = 0.17883277
  const b = 0.28466892
  const c = 0.55991073
  return v <= 0.5 ? (v * v) / 3 : (Math.exp((v - c) / a) + b) / 12
}

export function transferToLinear(t: Transfer, v: number): number {
  switch (t.kind) {
    case 'srgb':
      return srgbToLinear(v)
    case 'linear':
      return v
    case 'gamma':
      return Math.pow(Math.max(v, 0), t.gamma)
    case 'pq':
      return pqToLinear(v)
    case 'hlg':
      return hlgToLinear(v)
    case 'table': {
      const f = Math.min(Math.max(v, 0), 1) * (t.table.length - 1)
      const i = Math.floor(f)
      const j = Math.min(i + 1, t.table.length - 1)
      return t.table[i] + (t.table[j] - t.table[i]) * (f - i)
    }
    case 'para':
      return v >= t.d ? Math.pow(Math.max(t.a * v + t.b, 0), t.g) + t.e : t.c * v + t.f
  }
}

/** 색 정보(ICC 또는 nclx)에서 얻은 것. matrix = 그 원색의 선형 RGB → 선형 sRGB(같으면 null) */
export interface ColorInfo {
  matrix: Mat3 | null
  transfer: Transfer
  /** PQ · HLG — 선형으로 넘기고 여유를 남긴다 */
  hdr: boolean
  name: string
}

export const SRGB_INFO: ColorInfo = { matrix: null, transfer: { kind: 'srgb' }, hdr: false, name: 'sRGB' }

const nearIdentity = (m: Mat3): boolean => {
  const id = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  return m.every((v, i) => Math.abs(v - id[i]) < 0.004)
}

const toSrgb = (rgbToXyzD65: Mat3): Mat3 | null => {
  const m = mul(XYZ_SRGB, rgbToXyzD65)
  return nearIdentity(m) ? null : m
}

/** HEIF · AVIF 의 nclx(H.273 번호) */
export function nclxColor(primaries: number, transfer: number): ColorInfo {
  let matrix: Mat3 | null = null
  let name = 'sRGB'
  if (primaries === 9) {
    matrix = toSrgb(primariesMatrix(0.708, 0.292, 0.17, 0.797, 0.131, 0.046, D65[0], D65[1]))
    name = 'BT.2020'
  } else if (primaries === 12) {
    matrix = toSrgb(primariesMatrix(0.68, 0.32, 0.265, 0.69, 0.15, 0.06, D65[0], D65[1]))
    name = 'Display P3'
  } else if (primaries === 11) {
    matrix = toSrgb(primariesMatrix(0.68, 0.32, 0.265, 0.69, 0.15, 0.06, 0.314, 0.351))
    name = 'DCI-P3'
  }
  let t: Transfer = { kind: 'srgb' }
  if (transfer === 8) t = { kind: 'linear' }
  else if (transfer === 4) t = { kind: 'gamma', gamma: 2.2 }
  else if (transfer === 5) t = { kind: 'gamma', gamma: 2.8 }
  else if (transfer === 16) t = { kind: 'pq' }
  else if (transfer === 18) t = { kind: 'hlg' }
  const hdr = t.kind === 'pq' || t.kind === 'hlg'
  return { matrix, transfer: t, hdr, name: hdr ? `${name} ${t.kind.toUpperCase()}` : name }
}

/** ICC 프로파일(행렬 + 곡선 꼴)에서 원색과 감마. 표(LUT) 꼴 · CMYK 는 null */
export function iccColor(icc: Uint8Array): ColorInfo | null {
  if (icc.length < 132) return null
  const dv = new DataView(icc.buffer, icc.byteOffset, icc.byteLength)
  const sig = (p: number): string => String.fromCharCode(icc[p], icc[p + 1], icc[p + 2], icc[p + 3])
  if (sig(36) !== 'acsp' || sig(16) !== 'RGB ') return null
  const count = dv.getUint32(128)
  const tags = new Map<string, { off: number; len: number }>()
  for (let i = 0; i < count && 132 + i * 12 + 12 <= icc.length; i++) {
    const p = 132 + i * 12
    tags.set(sig(p), { off: dv.getUint32(p + 4), len: dv.getUint32(p + 8) })
  }
  const xyz = (name: string): [number, number, number] | null => {
    const t = tags.get(name)
    if (!t || t.off + 20 > icc.length || sig(t.off) !== 'XYZ ') return null
    return [dv.getInt32(t.off + 8) / 65536, dv.getInt32(t.off + 12) / 65536, dv.getInt32(t.off + 16) / 65536]
  }
  const r = xyz('rXYZ')
  const g = xyz('gXYZ')
  const b = xyz('bXYZ')
  if (!r || !g || !b) return null
  const d50: Mat3 = [r[0], g[0], b[0], r[1], g[1], b[1], r[2], g[2], b[2]]
  const matrix = toSrgb(mul(D50_TO_D65, d50))

  let transfer: Transfer = { kind: 'srgb' }
  const trc = tags.get('gTRC') ?? tags.get('rTRC')
  if (trc && trc.off + 12 <= icc.length) {
    const kind = sig(trc.off)
    if (kind === 'curv') {
      const n = dv.getUint32(trc.off + 8)
      if (n === 0) transfer = { kind: 'linear' }
      else if (n === 1) transfer = { kind: 'gamma', gamma: dv.getUint16(trc.off + 12) / 256 }
      else if (trc.off + 12 + n * 2 <= icc.length) {
        const table = new Float32Array(n)
        for (let i = 0; i < n; i++) table[i] = dv.getUint16(trc.off + 12 + i * 2) / 65535
        transfer = { kind: 'table', table }
      }
    } else if (kind === 'para') {
      const type = dv.getUint16(trc.off + 8)
      const need = [1, 3, 4, 5, 7][type] ?? 0
      if (need > 0 && trc.off + 12 + need * 4 <= icc.length) {
        const v = (i: number): number => dv.getInt32(trc.off + 12 + i * 4) / 65536
        const gm = v(0)
        if (type === 0) transfer = { kind: 'gamma', gamma: gm }
        else if (type === 1) transfer = { kind: 'para', g: gm, a: v(1), b: v(2), c: 0, d: -v(2) / v(1), e: 0, f: 0 }
        else if (type === 2) transfer = { kind: 'para', g: gm, a: v(1), b: v(2), c: 0, d: -v(2) / v(1), e: v(3), f: v(3) }
        else if (type === 3) transfer = { kind: 'para', g: gm, a: v(1), b: v(2), c: v(3), d: v(4), e: 0, f: 0 }
        else transfer = { kind: 'para', g: gm, a: v(1), b: v(2), c: v(3), d: v(4), e: v(5), f: v(6) }
      }
    }
  }
  // 곡선이 sRGB 와 사실상 같은가
  let same = true
  for (let i = 1; i < 16 && same; i++) if (Math.abs(transferToLinear(transfer, i / 16) - srgbToLinear(i / 16)) > 0.004) same = false
  if (same) transfer = { kind: 'srgb' }
  let name = 'ICC'
  const desc = tags.get('desc')
  if (desc && desc.off + 12 < icc.length && sig(desc.off) === 'desc') {
    const n = Math.min(dv.getUint32(desc.off + 8), 64, icc.length - desc.off - 12)
    let s = ''
    for (let i = 0; i < n && icc[desc.off + 12 + i] !== 0; i++) s += String.fromCharCode(icc[desc.off + 12 + i])
    if (s) name = s
  }
  if (!matrix && transfer.kind === 'srgb') return { ...SRGB_INFO, name }
  return { matrix, transfer, hdr: false, name }
}

export const needsConversion = (c: ColorInfo): boolean => c.matrix !== null || c.transfer.kind !== 'srgb'

export interface Converted {
  /** RGB(3) 또는 RGBA(4) 16비트 */
  data: Uint16Array
  channels: 3 | 4
  /** true 면 선형 sRGB(HDR), false 면 sRGB 감마 */
  linear: boolean
  baseExposure: number
  whiteLevel: number
}

/**
 * 부호값 배열을 sRGB 로. src 는 화소마다 ch 개(3 · 4), 값 범위 0..srcMax.
 * SDR 은 sRGB 감마 16비트로, HDR(PQ · HLG)은 선형 16비트 + 여유(baseExposure · whiteLevel)로 돌려준다.
 */
export function convertColor(src: Uint8Array | Uint8ClampedArray | Uint16Array, ch: 3 | 4, srcMax: number, color: ColorInfo): Converted {
  const pixels = Math.floor(src.length / ch)
  const out = new Uint16Array(pixels * ch)
  if (!needsConversion(color)) {
    // 이미 sRGB — 범위만 넓힌다
    const k = 65535 / srcMax
    for (let i = 0; i < out.length; i++) out[i] = src[i] * k + 0.5
    return { data: out, channels: ch, linear: false, baseExposure: 0, whiteLevel: 1 }
  }
  const lut = new Float32Array(srcMax + 1)
  // HDR: 기준 흰색이 1 이 되게 재고, 담을 수 있는 가장 밝은 값이 65535 에 오게 줄여 담는다
  let scale = 1
  let baseExposure = 0
  let whiteLevel = 1
  if (color.hdr) {
    const white = color.transfer.kind === 'pq' ? PQ_WHITE : HLG_WHITE
    // 기준 흰색 위 3 EV 까지 담는다
    baseExposure = 3
    whiteLevel = 8
    scale = 1 / (white * whiteLevel)
  }
  for (let i = 0; i <= srcMax; i++) lut[i] = transferToLinear(color.transfer, i / srcMax) * scale
  const m = color.matrix
  const enc = color.hdr ? null : encodeTable()
  const alphaK = 65535 / srcMax
  for (let p = 0, i = 0; p < pixels; p++, i += ch) {
    let r = lut[src[i]]
    let g = lut[src[i + 1]]
    let b = lut[src[i + 2]]
    if (m) {
      const R = m[0] * r + m[1] * g + m[2] * b
      const G = m[3] * r + m[4] * g + m[5] * b
      const B = m[6] * r + m[7] * g + m[8] * b
      r = R
      g = G
      b = B
    }
    r = r <= 0 ? 0 : r >= 1 ? 1 : r
    g = g <= 0 ? 0 : g >= 1 ? 1 : g
    b = b <= 0 ? 0 : b >= 1 ? 1 : b
    if (enc) {
      out[i] = enc[(r * ENC_MAX + 0.5) | 0]
      out[i + 1] = enc[(g * ENC_MAX + 0.5) | 0]
      out[i + 2] = enc[(b * ENC_MAX + 0.5) | 0]
    } else {
      out[i] = r * 65535 + 0.5
      out[i + 1] = g * 65535 + 0.5
      out[i + 2] = b * 65535 + 0.5
    }
    if (ch === 4) out[i + 3] = src[i + 3] * alphaK + 0.5
  }
  return { data: out, channels: ch, linear: color.hdr, baseExposure, whiteLevel }
}

const ENC_MAX = 65535
let encCache: Uint16Array | null = null
/** 선형(0..1 을 65536 칸) → sRGB 감마 16비트 */
function encodeTable(): Uint16Array {
  if (!encCache) {
    encCache = new Uint16Array(ENC_MAX + 1)
    for (let i = 0; i <= ENC_MAX; i++) encCache[i] = Math.round(linearToSrgb(i / ENC_MAX) * 65535)
  }
  return encCache
}
