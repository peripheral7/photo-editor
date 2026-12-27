// 16비트 PNG 풀기 — 브라우저는 8비트로 깎아 주므로 직접 푼다(얽힘 없는 것만)
import { iccColor, SRGB_INFO, type ColorInfo } from './colorspace'
import { inflate } from './inflate'

export interface DeepImage {
  width: number
  height: number
  /** RGB(3) 또는 RGBA(4), 값 0..65535 */
  data: Uint16Array
  channels: 3 | 4
  color: ColorInfo
}

/** PNG 머리에서 비트 깊이. PNG 가 아니면 0 */
export function pngBitDepth(head: Uint8Array): number {
  if (head.length < 26 || head[0] !== 0x89 || head[1] !== 0x50 || head[12] !== 0x49 || head[13] !== 0x48) return 0
  return head[24]
}

const paeth = (a: number, b: number, c: number): number => {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

/** 16비트 PNG → 화소. 얽힘(interlace) · 팔레트는 null(브라우저에 맡긴다) */
export async function decodePng16(bytes: Uint8Array): Promise<DeepImage | null> {
  if (pngBitDepth(bytes) !== 16) return null
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let width = 0
  let height = 0
  let colorType = 0
  let gamma = 0
  let icc: Uint8Array | null = null
  const idat: Uint8Array[] = []
  let p = 8
  while (p + 12 <= bytes.length) {
    const len = dv.getUint32(p)
    const type = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7])
    const body = p + 8
    if (body + len > bytes.length) break
    if (type === 'IHDR') {
      width = dv.getUint32(body)
      height = dv.getUint32(body + 4)
      colorType = bytes[body + 9]
      if (bytes[body + 12] !== 0 || bytes[body + 10] !== 0) return null
    } else if (type === 'IDAT') idat.push(bytes.subarray(body, body + len))
    else if (type === 'gAMA' && len === 4) gamma = dv.getUint32(body) / 100000
    else if (type === 'iCCP') {
      let z = body
      while (z < body + len && bytes[z] !== 0) z++
      try {
        icc = await inflate(bytes.subarray(z + 2, body + len))
      } catch {
        icc = null
      }
    } else if (type === 'IEND') break
    p = body + len + 4
  }
  const samples = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0
  if (!samples || !width || !height || idat.length === 0) return null
  let total = 0
  for (const c of idat) total += c.length
  const z = new Uint8Array(total)
  let at = 0
  for (const c of idat) {
    z.set(c, at)
    at += c.length
  }
  const raw = await inflate(z)
  const bpp = samples * 2
  const stride = width * bpp
  if (raw.length < (stride + 1) * height) return null
  // 줄 거르기 되돌리기(제자리)
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]
    const row = y * (stride + 1) + 1
    const up = row - (stride + 1)
    if (f === 1) for (let i = bpp; i < stride; i++) raw[row + i] = (raw[row + i] + raw[row + i - bpp]) & 255
    else if (f === 2) {
      if (y > 0) for (let i = 0; i < stride; i++) raw[row + i] = (raw[row + i] + raw[up + i]) & 255
    } else if (f === 3) {
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? raw[row + i - bpp] : 0
        const b = y > 0 ? raw[up + i] : 0
        raw[row + i] = (raw[row + i] + ((a + b) >> 1)) & 255
      }
    } else if (f === 4) {
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? raw[row + i - bpp] : 0
        const b = y > 0 ? raw[up + i] : 0
        const c = i >= bpp && y > 0 ? raw[up + i - bpp] : 0
        raw[row + i] = (raw[row + i] + paeth(a, b, c)) & 255
      }
    }
  }
  const channels: 3 | 4 = samples === 2 || samples === 4 ? 4 : 3
  const data = new Uint16Array(width * height * channels)
  let o = 0
  for (let y = 0; y < height; y++) {
    let i = y * (stride + 1) + 1
    for (let x = 0; x < width; x++) {
      if (samples >= 3) {
        data[o++] = (raw[i] << 8) | raw[i + 1]
        data[o++] = (raw[i + 2] << 8) | raw[i + 3]
        data[o++] = (raw[i + 4] << 8) | raw[i + 5]
        if (samples === 4) data[o++] = (raw[i + 6] << 8) | raw[i + 7]
      } else {
        const v = (raw[i] << 8) | raw[i + 1]
        data[o++] = v
        data[o++] = v
        data[o++] = v
        if (samples === 2) data[o++] = (raw[i + 2] << 8) | raw[i + 3]
      }
      i += bpp
    }
  }
  let color: ColorInfo = SRGB_INFO
  const fromIcc = icc ? iccColor(icc) : null
  if (fromIcc) color = fromIcc
  else if (gamma > 0.9) color = { matrix: null, transfer: { kind: 'linear' }, hdr: false, name: 'linear' }
  return { width, height, data, channels, color }
}
