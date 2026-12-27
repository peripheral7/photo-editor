// HEIC · HEIF 풀기 — libheif(wasm). 워커 안에서 부른다
import { convertColor, iccColor, needsConversion, nclxColor, SRGB_INFO, type ColorInfo, type Converted } from './colorspace'
import { DecodeError } from './protocol'

// ───────── libheif-js 1.23 이 내보내는 것 가운데 쓰는 것 ─────────
interface HeifChannel {
  id: number
  width: number
  height: number
  stride: number
  data: Uint8Array
}

interface HeifLib {
  heif_context_alloc(): unknown
  heif_context_free(ctx: unknown): void
  heif_context_read_from_memory(ctx: unknown, data: Uint8Array): { code: unknown; message?: string }
  heif_js_context_get_primary_image_handle(ctx: unknown): unknown
  heif_js_decode_image2(handle: unknown, colorspace: unknown, chroma: unknown): { image?: unknown; channels?: HeifChannel[]; code?: unknown; message?: string }
  heif_image_handle_get_width(handle: unknown): number
  heif_image_handle_get_height(handle: unknown): number
  heif_image_handle_has_alpha_channel(handle: unknown): number
  heif_image_handle_release(handle: unknown): void
  heif_image_release(image: unknown): void
  heif_error_code: { heif_error_Ok: unknown }
  heif_colorspace: { heif_colorspace_RGB: unknown }
  heif_chroma: { heif_chroma_interleaved_RGBA: unknown; heif_chroma_interleaved_RRGGBBAA_LE: unknown }
}

let libPromise: Promise<HeifLib> | null = null

function load(): Promise<HeifLib> {
  if (!libPromise) {
    libPromise = import('libheif-js/libheif-wasm/libheif-bundle.mjs').then(async (m) => {
      const lib = m.default() as HeifLib & { ready?: Promise<unknown> }
      // wasm 준비를 기다린다(묶음 꼴에 따라 ready 가 있다)
      if (lib.ready) await lib.ready
      return lib
    })
    libPromise.catch(() => {
      libPromise = null
    })
  }
  return libPromise
}

export interface HeifProps {
  /** 밝기 채널 비트 수 */
  bits: number
  color: ColorInfo
}

const tag = (u8: Uint8Array, p: number): string => String.fromCharCode(u8[p], u8[p + 1], u8[p + 2], u8[p + 3])

/**
 * 파일 머리(meta 상자)에서 비트 수와 색 정보. libheif 를 띄우지 않고 읽는다.
 * 상자 구조를 다 따라가지 않고 ipco 안의 hvcC · av1C · pixi · colr 를 찾는다(첫 것 = 주 그림인 파일이 대부분).
 */
export function heifProps(u8: Uint8Array): HeifProps {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
  let bits = 8
  let icc: ColorInfo | null = null
  let nclx: ColorInfo | null = null
  const walk = (start: number, end: number, depth: number): void => {
    let p = start
    let guard = 0
    while (p + 8 <= end && guard++ < 2048) {
      let size = dv.getUint32(p)
      let head = 8
      if (size === 1) {
        if (p + 16 > end) return
        size = dv.getUint32(p + 8) * 4294967296 + dv.getUint32(p + 12)
        head = 16
      } else if (size === 0) size = end - p
      if (size < head || p + size > end) return
      const type = tag(u8, p + 4)
      const body = p + head
      const bodyEnd = p + size
      if (type === 'meta' && depth === 0) walk(body + 4, bodyEnd, 1)
      else if (type === 'iprp' || type === 'ipco') walk(body, bodyEnd, depth + 1)
      else if (type === 'hvcC' && body + 19 <= bodyEnd) bits = Math.max(bits, (u8[body + 17] & 7) + 8)
      else if (type === 'av1C' && body + 3 <= bodyEnd) bits = Math.max(bits, u8[body + 2] & 0x40 ? (u8[body + 2] & 0x20 ? 12 : 10) : 8)
      else if (type === 'pixi' && body + 6 <= bodyEnd) bits = Math.max(bits, u8[body + 5])
      else if (type === 'colr' && body + 4 <= bodyEnd) {
        const kind = tag(u8, body)
        if (kind === 'nclx' && body + 8 <= bodyEnd) nclx ??= nclxColor(dv.getUint16(body + 4), dv.getUint16(body + 6))
        else if (kind === 'prof' || kind === 'rICC') icc ??= iccColor(u8.subarray(body + 4, bodyEnd))
      }
      p += size
    }
  }
  try {
    walk(0, Math.min(u8.length, 4 * 1024 * 1024), 0)
  } catch {
    // 깨진 머리 — 기본값
  }
  return { bits, color: icc ?? nclx ?? SRGB_INFO }
}

/**
 * EXIF 항목의 TIFF 바이트. 항목 정보(iinf) 에서 'Exif' 를 찾고 위치표(iloc)로 자리를 구한다.
 * exifr 는 일부 인코더가 쓴 HEIC 의 EXIF 자리를 못 찾아서 직접 꺼내 TIFF 로 넘긴다.
 */
export function heifExifTiff(u8: Uint8Array): Uint8Array | undefined {
  try {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
    const find = (start: number, end: number, want: string): [number, number] | null => {
      let p = start
      let guard = 0
      while (p + 8 <= end && guard++ < 2048) {
        const size = dv.getUint32(p) || end - p
        if (size < 8 || p + size > end) return null
        if (tag(u8, p + 4) === want) return [p + 8, p + size]
        p += size
      }
      return null
    }
    const meta = find(0, u8.length, 'meta')
    if (!meta) return undefined
    const inner: [number, number] = [meta[0] + 4, meta[1]]
    const iinf = find(inner[0], inner[1], 'iinf')
    const iloc = find(inner[0], inner[1], 'iloc')
    if (!iinf || !iloc) return undefined
    // 항목 정보에서 Exif 의 번호
    let exifId = -1
    {
      const version = u8[iinf[0]]
      let p = iinf[0] + 4 + (version === 0 ? 2 : 4)
      let guard = 0
      while (p + 8 <= iinf[1] && guard++ < 4096) {
        const size = dv.getUint32(p)
        if (size < 12 || p + size > iinf[1]) break
        if (tag(u8, p + 4) === 'infe') {
          const v = u8[p + 8]
          const idAt = p + 12
          const id = v >= 3 ? dv.getUint32(idAt) : dv.getUint16(idAt)
          const typeAt = idAt + (v >= 3 ? 4 : 2) + 2
          if (v >= 2 && typeAt + 4 <= p + size && tag(u8, typeAt) === 'Exif') exifId = id
        }
        p += size
      }
    }
    if (exifId < 0) return undefined
    // 위치표
    const version = u8[iloc[0]]
    let p = iloc[0] + 4
    const offsetSize = u8[p] >> 4
    const lengthSize = u8[p] & 15
    const baseSize = u8[p + 1] >> 4
    const indexSize = version > 0 ? u8[p + 1] & 15 : 0
    p += 2
    const count = version < 2 ? dv.getUint16(p) : dv.getUint32(p)
    p += version < 2 ? 2 : 4
    const read = (size: number): number => {
      let v = 0
      for (let i = 0; i < size; i++) v = v * 256 + u8[p + i]
      p += size
      return v
    }
    for (let i = 0; i < count && p < iloc[1]; i++) {
      const id = read(version < 2 ? 2 : 4)
      const method = version > 0 ? read(2) & 15 : 0
      read(2)
      const base = read(baseSize)
      const extents = read(2)
      let first: [number, number] | null = null
      for (let e = 0; e < extents; e++) {
        if (indexSize) read(indexSize)
        const off = read(offsetSize)
        const len = read(lengthSize)
        first ??= [base + off, len]
      }
      if (id !== exifId || method !== 0 || !first) continue
      const [at, len] = first
      if (len < 12 || at + len > u8.length) return undefined
      // 앞 4바이트 = TIFF 머리까지 건너뛸 길이
      const skip = dv.getUint32(at)
      const start = at + 4 + skip
      if (start + 8 > at + len) return undefined
      const bo = dv.getUint16(start)
      return bo === 0x4949 || bo === 0x4d4d ? u8.subarray(start, at + len) : undefined
    }
  } catch {
    // 깨진 상자
  }
  return undefined
}

export interface HeifImage {
  width: number
  height: number
  /** 8비트 sRGB RGBA, 또는 16비트(색 바꿈 · 10비트 이상) */
  pixels: { type: 'u8'; data: Uint8ClampedArray } | ({ type: 'u16' } & Converted)
  bits: number
  colorName: string
}

/** HEIC 바이트 → 화소. 돌리기 · 뒤집기(irot · imir)는 libheif 가 적용해 준다 */
export async function decodeHeif(bytes: Uint8Array): Promise<HeifImage> {
  let lib: HeifLib
  try {
    lib = await load()
  } catch (err) {
    throw new DecodeError('failed', `libheif load: ${err instanceof Error ? err.message : String(err)}`)
  }
  const props = heifProps(bytes)
  const ctx = lib.heif_context_alloc()
  let handle: unknown = null
  let image: unknown = null
  try {
    const err = lib.heif_context_read_from_memory(ctx, bytes)
    if (err.code !== lib.heif_error_code.heif_error_Ok) throw new DecodeError('corrupt', `libheif: ${err.message ?? 'cannot parse'}`)
    handle = lib.heif_js_context_get_primary_image_handle(ctx)
    if (!handle || (handle as { code?: unknown }).code !== undefined) throw new DecodeError('corrupt', 'libheif: no primary image')
    const width = lib.heif_image_handle_get_width(handle)
    const height = lib.heif_image_handle_get_height(handle)
    const deep = props.bits > 8
    const res = lib.heif_js_decode_image2(handle, lib.heif_colorspace.heif_colorspace_RGB, deep ? lib.heif_chroma.heif_chroma_interleaved_RRGGBBAA_LE : lib.heif_chroma.heif_chroma_interleaved_RGBA)
    const ch = res?.channels?.[0]
    if (!res || res.code !== undefined || !ch) throw new DecodeError('unsupported', `libheif: ${res?.message ?? 'decode failed'}`)
    image = res.image
    const w = ch.width || width
    const h = ch.height || height
    const convert = deep || needsConversion(props.color)
    if (!deep) {
      // 줄 채움(stride)을 걷어 낸다
      const rgba = new Uint8ClampedArray(w * h * 4)
      if (ch.stride === w * 4) rgba.set(ch.data.subarray(0, w * h * 4))
      else for (let y = 0; y < h; y++) rgba.set(ch.data.subarray(y * ch.stride, y * ch.stride + w * 4), y * w * 4)
      if (!convert) return { width: w, height: h, pixels: { type: 'u8', data: rgba }, bits: 8, colorName: props.color.name }
      return { width: w, height: h, pixels: { type: 'u16', ...convertColor(rgba, 4, 255, props.color) }, bits: 8, colorName: props.color.name }
    }
    // 10 · 12비트: 16비트 칸에 그 비트 수 범위로 들어 있다
    const src = new Uint16Array(w * h * 4)
    const view = new DataView(ch.data.buffer, ch.data.byteOffset, ch.data.byteLength)
    for (let y = 0; y < h; y++) {
      let p = y * ch.stride
      let o = y * w * 4
      for (let x = 0; x < w * 4; x++, p += 2) src[o++] = view.getUint16(p, true)
    }
    const max = (1 << props.bits) - 1
    return { width: w, height: h, pixels: { type: 'u16', ...convertColor(src, 4, max, props.color) }, bits: props.bits, colorName: props.color.name }
  } catch (err) {
    if (err instanceof DecodeError) throw err
    if (err instanceof RangeError) throw new DecodeError('memory', err.message)
    throw new DecodeError('corrupt', err instanceof Error ? err.message : 'libheif failed')
  } finally {
    if (image) lib.heif_image_release(image)
    if (handle && (handle as { code?: unknown }).code === undefined) lib.heif_image_handle_release(handle)
    lib.heif_context_free(ctx)
  }
}
