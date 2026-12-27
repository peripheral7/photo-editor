// 일반 TIFF 풀기 — 8 · 16비트 RGB · 회색, 무압축 · LZW · Deflate · PackBits, 줄 묶음 · 타일
// 브라우저 대부분이 TIFF 를 못 풀고, 푸는 곳도 8비트로 깎는다. 사진 편집기가 내보낸 16비트 TIFF 를 그대로 받기 위한 것.
import { iccColor, SRGB_INFO, type ColorInfo } from './colorspace'
import { inflate } from './inflate'
import type { DeepImage } from './png16'

export interface TiffImage extends Omit<DeepImage, 'data'> {
  data: Uint16Array | Uint8Array
  bits: 8 | 16
  /** EXIF 방향 1..8 */
  orientation: number
}

const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4]

interface Ifd {
  get(tag: number, i?: number): number
  count(tag: number): number
  bytes(tag: number): Uint8Array | null
  next: number
}

function readIfd(dv: DataView, off: number, le: boolean): Ifd | null {
  if (off <= 0 || off + 2 > dv.byteLength) return null
  const n = dv.getUint16(off, le)
  if (off + 2 + n * 12 + 4 > dv.byteLength) return null
  const tags = new Map<number, { type: number; count: number; pos: number }>()
  for (let i = 0; i < n; i++) {
    const p = off + 2 + i * 12
    const type = dv.getUint16(p + 2, le)
    const count = dv.getUint32(p + 4, le)
    const size = (TYPE_SIZE[type] ?? 0) * count
    const pos = size <= 4 ? p + 8 : dv.getUint32(p + 8, le)
    if (size === 0 || pos + size > dv.byteLength) continue
    tags.set(dv.getUint16(p, le), { type, count, pos })
  }
  return {
    get(tag, i = 0) {
      const e = tags.get(tag)
      if (!e || i >= e.count) return 0
      const p = e.pos + i * TYPE_SIZE[e.type]
      return e.type === 3 ? dv.getUint16(p, le) : e.type === 4 ? dv.getUint32(p, le) : e.type === 1 || e.type === 7 ? dv.getUint8(p) : 0
    },
    count: (tag) => tags.get(tag)?.count ?? 0,
    bytes(tag) {
      const e = tags.get(tag)
      return e ? new Uint8Array(dv.buffer, dv.byteOffset + e.pos, e.count * TYPE_SIZE[e.type]) : null
    },
    next: dv.getUint32(off + 2 + n * 12, le),
  }
}

/** TIFF LZW(큰 끝 비트 순서, 코드 9..12비트, 한 칸 일찍 넓힘) */
export function lzwDecode(src: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected)
  // 사전: 앞 코드 · 끝 글자 · 길이
  const prefix = new Int32Array(4096)
  const suffix = new Uint8Array(4096)
  const length = new Uint16Array(4096)
  for (let i = 0; i < 256; i++) {
    prefix[i] = -1
    suffix[i] = i
    length[i] = 1
  }
  let next = 258
  let bits = 9
  let buf = 0
  let have = 0
  let pos = 0
  let o = 0
  let prev = -1
  const emit = (code: number): void => {
    // 뒤에서부터 채운다
    const len = length[code]
    let c = code
    let at = o + len - 1
    while (c >= 0) {
      if (at < expected) out[at] = suffix[c]
      at--
      c = prefix[c]
    }
    o += len
  }
  const firstChar = (code: number): number => {
    let c = code
    while (prefix[c] >= 0) c = prefix[c]
    return suffix[c]
  }
  while (o < expected) {
    while (have < bits) {
      if (pos >= src.length) return out
      buf = ((buf << 8) | src[pos++]) >>> 0
      have += 8
    }
    const code = (buf >>> (have - bits)) & ((1 << bits) - 1)
    have -= bits
    buf &= (1 << have) - 1
    if (code === 257) break
    if (code === 256) {
      next = 258
      bits = 9
      prev = -1
      continue
    }
    if (prev < 0) {
      if (code >= 256) break
      out[o++] = code
      prev = code
      continue
    }
    if (code < next) {
      emit(code)
      if (next < 4096) {
        prefix[next] = prev
        suffix[next] = firstChar(code)
        length[next] = length[prev] + 1
        next++
      }
    } else {
      // 아직 없는 코드 = 앞 글 + 앞 글의 첫 글자
      if (next >= 4096) break
      prefix[next] = prev
      suffix[next] = firstChar(prev)
      length[next] = length[prev] + 1
      next++
      emit(code)
    }
    prev = code
    bits = next >= 2047 ? 12 : next >= 1023 ? 11 : next >= 511 ? 10 : 9
  }
  return out
}

function packBits(src: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected)
  let i = 0
  let o = 0
  while (i < src.length && o < expected) {
    const n = (src[i++] << 24) >> 24
    if (n >= 0) {
      for (let k = 0; k <= n && o < expected && i < src.length; k++) out[o++] = src[i++]
    } else if (n !== -128) {
      const v = src[i++]
      for (let k = 0; k <= -n && o < expected; k++) out[o++] = v
    }
  }
  return out
}

/** TIFF → 화소. 못 다루는 꼴(CMYK · 실수 · 판 나눔 · JPEG 압축)은 null */
export async function decodeTiff(bytes: Uint8Array): Promise<TiffImage | null> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 16) return null
  const bo = dv.getUint16(0)
  if (bo !== 0x4949 && bo !== 0x4d4d) return null
  const le = bo === 0x4949
  if (dv.getUint16(2, le) !== 42) return null
  // 가장 큰 그림(첫 IFD 가 썸네일인 파일도 있다)
  let ifd: Ifd | null = null
  let off = dv.getUint32(4, le)
  for (let i = 0; i < 16 && off > 0; i++) {
    const cur = readIfd(dv, off, le)
    if (!cur) break
    if (!ifd || cur.get(0x100) * cur.get(0x101) > ifd.get(0x100) * ifd.get(0x101)) ifd = cur
    off = cur.next
  }
  if (!ifd) return null
  const width = ifd.get(0x100)
  const height = ifd.get(0x101)
  const bits = ifd.get(0x102) || 1
  const spp = ifd.get(0x115) || 1
  const comp = ifd.get(0x103) || 1
  const photo = ifd.get(0x106)
  const planar = ifd.get(0x11c) || 1
  const format = ifd.get(0x153) || 1
  const predictor = ifd.get(0x13d) || 1
  if (!width || !height || (bits !== 8 && bits !== 16) || planar !== 1 || format !== 1 || photo > 2 || spp > 5) return null
  for (let i = 1; i < Math.min(spp, ifd.count(0x102)); i++) if (ifd.get(0x102, i) !== bits) return null
  if (![1, 5, 8, 32946, 32773].includes(comp)) return null
  if ((photo === 2 && spp < 3) || (photo < 2 && spp > 2)) return null

  const bps = bits / 8
  const pixelBytes = spp * bps
  const tiled = ifd.count(0x144) > 0
  const blockW = tiled ? ifd.get(0x142) : width
  const blockH = tiled ? ifd.get(0x143) : ifd.get(0x116) || height
  const offTag = tiled ? 0x144 : 0x111
  const cntTag = tiled ? 0x145 : 0x117
  const blocks = ifd.count(offTag)
  if (!blockW || !blockH || blocks === 0) return null
  const across = tiled ? Math.ceil(width / blockW) : 1

  const hasAlpha = (photo === 2 && spp >= 4) || (photo < 2 && spp >= 2)
  const channels: 3 | 4 = hasAlpha ? 4 : 3
  const data = bits === 16 ? new Uint16Array(width * height * channels) : new Uint8Array(width * height * channels)
  const maxV = bits === 16 ? 65535 : 255
  if (hasAlpha) for (let i = 3; i < data.length; i += 4) data[i] = maxV

  for (let b = 0; b < blocks; b++) {
    const start = ifd.get(offTag, b)
    const count = ifd.get(cntTag, b) || (comp === 1 ? blockW * blockH * pixelBytes : 0)
    if (start <= 0 || start >= bytes.length) continue
    const bx = tiled ? (b % across) * blockW : 0
    const by = tiled ? Math.floor(b / across) * blockH : b * blockH
    if (by >= height) break
    const rows = tiled ? blockH : Math.min(blockH, height - by)
    const need = blockW * rows * pixelBytes
    const chunk = bytes.subarray(start, Math.min(start + count, bytes.length))
    let raw: Uint8Array
    if (comp === 1) raw = chunk
    else if (comp === 5) raw = lzwDecode(chunk, need)
    else if (comp === 32773) raw = packBits(chunk, need)
    else raw = await inflate(chunk)
    if (raw.length < need) {
      const padded = new Uint8Array(need)
      padded.set(raw)
      raw = padded
    }
    const rowBytes = blockW * pixelBytes
    // 가로 예측 되돌리기: 8비트는 바이트, 16비트는 낱말 단위
    if (predictor === 2) {
      if (raw === chunk) raw = raw.slice()
      for (let y = 0; y < rows; y++) {
        const r0 = y * rowBytes
        if (bits === 8) {
          for (let i = pixelBytes; i < rowBytes; i++) raw[r0 + i] = (raw[r0 + i] + raw[r0 + i - pixelBytes]) & 255
        } else {
          for (let i = pixelBytes; i < rowBytes; i += 2) {
            const a = le ? raw[r0 + i] | (raw[r0 + i + 1] << 8) : (raw[r0 + i] << 8) | raw[r0 + i + 1]
            const p = i - pixelBytes
            const q = le ? raw[r0 + p] | (raw[r0 + p + 1] << 8) : (raw[r0 + p] << 8) | raw[r0 + p + 1]
            const v = (a + q) & 65535
            if (le) {
              raw[r0 + i] = v & 255
              raw[r0 + i + 1] = v >> 8
            } else {
              raw[r0 + i] = v >> 8
              raw[r0 + i + 1] = v & 255
            }
          }
        }
      }
    }
    const read = (p: number): number => (bits === 8 ? raw[p] : le ? raw[p] | (raw[p + 1] << 8) : (raw[p] << 8) | raw[p + 1])
    const cols = Math.min(blockW, width - bx)
    for (let y = 0; y < rows && by + y < height; y++) {
      let s = y * rowBytes
      let d = ((by + y) * width + bx) * channels
      for (let x = 0; x < cols; x++) {
        if (photo === 2) {
          data[d] = read(s)
          data[d + 1] = read(s + bps)
          data[d + 2] = read(s + 2 * bps)
          if (hasAlpha) data[d + 3] = read(s + 3 * bps)
        } else {
          let v = read(s)
          if (photo === 0) v = maxV - v
          data[d] = v
          data[d + 1] = v
          data[d + 2] = v
          if (hasAlpha) data[d + 3] = read(s + bps)
        }
        s += pixelBytes
        d += channels
      }
    }
  }
  let color: ColorInfo = SRGB_INFO
  const icc = ifd.bytes(34675)
  if (icc) color = iccColor(icc) ?? SRGB_INFO
  const o = ifd.get(0x112)
  return { width, height, data, channels, bits: bits as 8 | 16, color, orientation: o >= 1 && o <= 8 ? o : 1 }
}
