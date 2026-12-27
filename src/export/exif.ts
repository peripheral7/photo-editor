// EXIF 쓰기(순수 함수): 원본 APP1 고쳐 쓰기 · 촬영 정보로 새로 만들기 · JPEG 에 끼워 넣기
// 본문은 모두 "Exif\0\0" + TIFF 모양(DecodedImage.exif 와 같다)
import type { ImageMeta } from '../core/types'

export type ExifFields = Partial<Pick<ImageMeta, 'make' | 'model' | 'lens' | 'iso' | 'shutter' | 'aperture' | 'focalLength' | 'takenAt'>>

export interface PixelSize {
  width: number
  height: number
}

const HEAD = [0x45, 0x78, 0x69, 0x66, 0, 0]
/** APP1 본문이 담을 수 있는 가장 큰 크기(길이 2바이트 포함 65535) */
export const APP1_MAX = 65533
export const SOFTWARE = 'Hyeonsangsil'

const T_ASCII = 2
const T_SHORT = 3
const T_LONG = 4
const T_RATIONAL = 5
const T_UNDEFINED = 7
const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8]

const TAG_WIDTH = 0x0100
const TAG_HEIGHT = 0x0101
const TAG_MAKE = 0x010f
const TAG_MODEL = 0x0110
const TAG_STRIPS = 0x0111
const TAG_ORIENTATION = 0x0112
const TAG_SOFTWARE = 0x0131
const TAG_DATETIME = 0x0132
const TAG_THUMB = 0x0201
const TAG_EXIF_IFD = 0x8769
const TAG_GPS_IFD = 0x8825
const TAG_EXPOSURE = 0x829a
const TAG_FNUMBER = 0x829d
const TAG_ISO = 0x8827
const TAG_ISO_SPEED = 0x8833
const TAG_SENS_TYPE = 0x8830
const TAG_EXIF_VERSION = 0x9000
const TAG_DATE_ORIGINAL = 0x9003
const TAG_OFFSET_ORIGINAL = 0x9011
const TAG_FOCAL = 0x920a
const TAG_COLOR_SPACE = 0xa001
const TAG_PIXEL_X = 0xa002
const TAG_PIXEL_Y = 0xa003
const TAG_INTEROP_IFD = 0xa005
const TAG_LENS_MODEL = 0xa434

const hasHead = (u8: Uint8Array): boolean => u8.length >= 14 && HEAD.every((b, i) => u8[i] === b)

// ───────── 원본 EXIF 고쳐 쓰기 ─────────

interface Tiff {
  dv: DataView
  le: boolean
  size: number
}

interface Entry {
  tag: number
  type: number
  count: number
  /** 값 칸 자리(TIFF 기준) */
  at: number
}

function readIfd(t: Tiff, off: number): { entries: Entry[]; next: number; nextAt: number; end: number } | null {
  if (off < 8 || off + 2 > t.size) return null
  const n = t.dv.getUint16(off, t.le)
  const end = off + 2 + n * 12 + 4
  if (n === 0 || n > 512 || off + 2 + n * 12 > t.size) return null
  const entries: Entry[] = []
  for (let i = 0; i < n; i++) {
    const e = off + 2 + i * 12
    entries.push({ tag: t.dv.getUint16(e, t.le), type: t.dv.getUint16(e + 2, t.le), count: t.dv.getUint32(e + 4, t.le), at: e + 8 })
  }
  // 다음 IFD 주소 칸이 잘려 있으면 없는 것으로
  const nextAt = end <= t.size ? end - 4 : -1
  return { entries, next: nextAt < 0 ? 0 : t.dv.getUint32(nextAt, t.le), nextAt, end: Math.min(end, t.size) }
}

const byteLen = (e: Entry): number => (TYPE_SIZE[e.type] ?? 1) * e.count

/** 값 하나(SHORT · LONG, 칸 안)를 바꾼다 */
function setInline(t: Tiff, e: Entry, value: number): void {
  if (e.count !== 1) return
  if (e.type === T_SHORT) t.dv.setUint16(e.at, Math.min(0xffff, value), t.le)
  else if (e.type === T_LONG) t.dv.setUint32(e.at, value, t.le)
}

/** 그 IFD 와 딸린 IFD 가 쓰는 맨 끝 자리 */
function extent(t: Tiff, off: number, seen: Set<number>): number {
  if (seen.has(off) || seen.size > 16) return 0
  seen.add(off)
  const ifd = readIfd(t, off)
  if (!ifd) return 0
  let end = ifd.end
  for (const e of ifd.entries) {
    const len = byteLen(e)
    if (len > 4) end = Math.max(end, t.dv.getUint32(e.at, t.le) + len)
    if ((e.tag === TAG_EXIF_IFD || e.tag === TAG_GPS_IFD || e.tag === TAG_INTEROP_IFD) && e.count === 1) end = Math.max(end, extent(t, t.dv.getUint32(e.at, t.le), seen))
  }
  return end
}

export interface ExifOptions {
  /** 위치 정보(GPS IFD)를 뺀다. 기본 true */
  stripGps?: boolean
}

/** "Exif\0\0" + TIFF 본문을 연다. 모양이 이상하면 null */
function openTiff(body: Uint8Array): { t: Tiff; ifd0Off: number } | null {
  if (!hasHead(body)) return null
  const t: Tiff = { dv: new DataView(body.buffer, body.byteOffset + 6, body.length - 6), le: false, size: body.length - 6 }
  const order = t.dv.getUint16(0)
  if (order === 0x4949) t.le = true
  else if (order !== 0x4d4d) return null
  if (t.dv.getUint16(2, t.le) !== 42) return null
  return { t, ifd0Off: t.dv.getUint32(4, t.le) }
}

const tiffBytes = (t: Tiff): Uint8Array => new Uint8Array(t.dv.buffer, t.dv.byteOffset, t.size)

/** 원본 APP1 본문에 위치 정보(GPS IFD)가 있는가 */
export function hasGps(app1: Uint8Array | null | undefined): boolean {
  const o = app1 ? openTiff(app1) : null
  return !!o && !!readIfd(o.t, o.ifd0Off)?.entries.some((e) => e.tag === TAG_GPS_IFD)
}

/** GPS IFD 의 값과 목록을 0 으로 덮는다. 읽지 못하면 false */
function wipeGpsIfd(t: Tiff, off: number): boolean {
  const ifd = readIfd(t, off)
  if (!ifd) return false
  const bytes = tiffBytes(t)
  for (const e of ifd.entries) {
    const len = byteLen(e)
    if (len <= 4) continue
    const at = t.dv.getUint32(e.at, t.le)
    if (at < 8 || at + len > t.size) return false
    bytes.fill(0, at, at + len)
  }
  bytes.fill(0, off, ifd.end)
  return true
}

/**
 * IFD0 에서 GPS 칸을 빼고(뒤 칸을 한 칸 당김) GPS IFD 를 0 으로 덮는다. 다른 자리는 옮기지 않는다.
 * 깨끗이 빼지 못하면 false — 그때는 원본 EXIF 를 쓰지 않는다
 */
function dropGps(t: Tiff, ifd0Off: number): boolean {
  for (let guard = 0; guard < 4; guard++) {
    const ifd = readIfd(t, ifd0Off)
    if (!ifd) return false
    const n = ifd.entries.length
    const i = ifd.entries.findIndex((e) => e.tag === TAG_GPS_IFD)
    if (i < 0) return true
    const e = ifd.entries[i]
    if (n === 1 || e.count !== 1 || byteLen(e) !== 4) return false
    if (!wipeGpsIfd(t, t.dv.getUint32(e.at, t.le))) return false
    const bytes = tiffBytes(t)
    const from = ifd0Off + 2 + (i + 1) * 12
    const tail = Math.min(ifd0Off + 2 + n * 12 + 4, t.size)
    bytes.copyWithin(from - 12, from, tail)
    bytes.fill(0, tail - 12, tail)
    t.dv.setUint16(ifd0Off, n - 1, t.le)
  }
  return false
}

/**
 * 원본 APP1 본문을 내보낸 그림에 맞게 고친다: 방향 1, 화소 크기, sRGB, 옛 썸네일 떼기, 위치 정보 빼기(기본).
 * 자리를 옮기지 않고 값만 바꾼다(제조사 노트 안의 주소가 깨지지 않게). 모양이 이상하면 null
 */
export function patchExif(app1: Uint8Array, size: PixelSize, opts: ExifOptions = {}): Uint8Array | null {
  if (!hasHead(app1)) return null
  const out = app1.slice()
  const opened = openTiff(out)
  if (!opened) return null
  const { t, ifd0Off } = opened
  if (opts.stripGps !== false && !dropGps(t, ifd0Off)) return null
  const ifd0 = readIfd(t, ifd0Off)
  if (!ifd0) return null
  for (const e of ifd0.entries) {
    if (e.tag === TAG_ORIENTATION) setInline(t, e, 1)
    else if (e.tag === TAG_WIDTH) setInline(t, e, size.width)
    else if (e.tag === TAG_HEIGHT) setInline(t, e, size.height)
    else if (e.tag === TAG_EXIF_IFD && e.count === 1) {
      const sub = readIfd(t, t.dv.getUint32(e.at, t.le))
      for (const x of sub?.entries ?? []) {
        if (x.tag === TAG_PIXEL_X) setInline(t, x, size.width)
        else if (x.tag === TAG_PIXEL_Y) setInline(t, x, size.height)
        else if (x.tag === TAG_COLOR_SPACE) setInline(t, x, 1)
      }
    }
  }
  // 옛 썸네일(IFD1) — 편집 전 모습이라 뗀다
  let cut = out.length
  if (ifd0.next !== 0 && ifd0.nextAt >= 0) {
    const ifd1 = readIfd(t, ifd0.next)
    t.dv.setUint32(ifd0.nextAt, 0, t.le)
    if (ifd1) {
      let start = ifd0.next
      for (const e of ifd1.entries) {
        if (byteLen(e) > 4 || e.tag === TAG_THUMB || e.tag === TAG_STRIPS) start = Math.min(start, t.dv.getUint32(e.at, t.le))
      }
      // 썸네일이 맨 뒤에 몰려 있을 때만 잘라 낸다
      if (start >= extent(t, ifd0Off, new Set())) cut = Math.min(cut, 6 + start)
    }
  }
  const body = cut < out.length ? out.slice(0, cut) : out
  return body.length <= APP1_MAX ? body : null
}

// ───────── 새로 만들기 ─────────

interface Field {
  tag: number
  type: number
  count: number
  data: Uint8Array
}

const ascii = (tag: number, s: string): Field | null => {
  // 아스키만 — 다른 글자는 물음표
  const clean = s.replace(/[^\x20-\x7e]/g, '?').trim()
  if (!clean) return null
  const data = new Uint8Array(clean.length + 1)
  for (let i = 0; i < clean.length; i++) data[i] = clean.charCodeAt(i)
  return { tag, type: T_ASCII, count: data.length, data }
}

const short = (tag: number, v: number): Field => {
  const data = new Uint8Array(2)
  new DataView(data.buffer).setUint16(0, Math.min(0xffff, Math.max(0, Math.round(v))), true)
  return { tag, type: T_SHORT, count: 1, data }
}

const long = (tag: number, v: number): Field => {
  const data = new Uint8Array(4)
  new DataView(data.buffer).setUint32(0, Math.min(0xffffffff, Math.max(0, Math.round(v))), true)
  return { tag, type: T_LONG, count: 1, data }
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))

/** 값 → 분수. 셔터는 1/250 꼴을 먼저 찾는다 */
export function toRational(v: number, prefer: 'unit' | 'decimal' = 'decimal'): [number, number] {
  if (!Number.isFinite(v) || v <= 0) return [0, 1]
  if (prefer === 'unit' && v < 1) {
    const den = Math.round(1 / v)
    if (Math.abs(1 / den - v) / v < 0.005) return [1, den]
  }
  let den = 1
  while (den < 100000 && Math.abs(Math.round(v * den) / den - v) / v > 1e-4) den *= 10
  const num = Math.round(v * den)
  const g = gcd(num, den) || 1
  return [num / g, den / g]
}

const rational = (tag: number, r: [number, number]): Field => {
  const data = new Uint8Array(8)
  const dv = new DataView(data.buffer)
  dv.setUint32(0, Math.min(0xffffffff, r[0]), true)
  dv.setUint32(4, Math.min(0xffffffff, r[1]), true)
  return { tag, type: T_RATIONAL, count: 1, data }
}

const undefinedBytes = (tag: number, s: string): Field => ({ tag, type: T_UNDEFINED, count: s.length, data: Uint8Array.from(s, (c) => c.charCodeAt(0)) })

/** ISO 8601 → EXIF 시각 "2026:05:17 14:23:05" 와 시간대("+09:00", 없으면 null) */
export function exifDateParts(iso: string | undefined): { date: string; offset: string | null } | null {
  if (!iso) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})?$/.exec(iso)
  if (!m) return null
  return { date: `${m[1]}:${m[2]}:${m[3]} ${m[4]}:${m[5]}:${m[6]}`, offset: m[7] ? (m[7] === 'Z' ? '+00:00' : m[7]) : null }
}

const positive = (v: number | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

/** 넣을 촬영 정보가 하나라도 있는가 */
export function hasExifFields(meta: ExifFields | null | undefined): boolean {
  if (!meta) return false
  return !!(meta.make || meta.model || meta.lens || positive(meta.iso) || positive(meta.shutter) || positive(meta.aperture) || positive(meta.focalLength) || exifDateParts(meta.takenAt))
}

function layout(fields: Field[], at: number): { dir: Uint8Array; data: Uint8Array; size: number } {
  const sorted = [...fields].sort((a, b) => a.tag - b.tag)
  const dir = new Uint8Array(2 + sorted.length * 12 + 4)
  const dv = new DataView(dir.buffer)
  dv.setUint16(0, sorted.length, true)
  const chunks: Uint8Array[] = []
  let dataAt = at + dir.length
  sorted.forEach((f, i) => {
    const e = 2 + i * 12
    dv.setUint16(e, f.tag, true)
    dv.setUint16(e + 2, f.type, true)
    dv.setUint32(e + 4, f.count, true)
    if (f.data.length <= 4) dir.set(f.data, e + 8)
    else {
      dv.setUint32(e + 8, dataAt, true)
      // 낱말 경계(짝수)에 맞춘다
      const padded = new Uint8Array(f.data.length + (f.data.length % 2))
      padded.set(f.data)
      chunks.push(padded)
      dataAt += padded.length
    }
  })
  const data = new Uint8Array(dataAt - at - dir.length)
  let p = 0
  for (const c of chunks) {
    data.set(c, p)
    p += c.length
  }
  return { dir, data, size: dir.length + data.length }
}

/**
 * 촬영 정보로 가장 작은 EXIF 를 만든다(RAW 처럼 원본 APP1 이 없을 때).
 * 제조사 · 기종 · 렌즈 · ISO · 셔터 · 조리개 · 초점거리 · 시각 + 방향 1 · sRGB · 화소 크기
 */
export function buildExif(meta: ExifFields, size: PixelSize): Uint8Array {
  const when = exifDateParts(meta.takenAt)
  const keep = (list: (Field | null | false | undefined)[]): Field[] => list.filter((f): f is Field => !!f)
  const sub = keep([
    positive(meta.shutter) && rational(TAG_EXPOSURE, toRational(meta.shutter, 'unit')),
    positive(meta.aperture) && rational(TAG_FNUMBER, toRational(Math.round(meta.aperture * 100) / 100)),
    positive(meta.iso) && short(TAG_ISO, meta.iso),
    positive(meta.iso) && meta.iso > 0xffff && short(TAG_SENS_TYPE, 3),
    positive(meta.iso) && meta.iso > 0xffff && long(TAG_ISO_SPEED, meta.iso),
    undefinedBytes(TAG_EXIF_VERSION, '0232'),
    when && ascii(TAG_DATE_ORIGINAL, when.date),
    when?.offset ? ascii(TAG_OFFSET_ORIGINAL, when.offset) : null,
    positive(meta.focalLength) && rational(TAG_FOCAL, toRational(Math.round(meta.focalLength * 10) / 10)),
    short(TAG_COLOR_SPACE, 1),
    long(TAG_PIXEL_X, size.width),
    long(TAG_PIXEL_Y, size.height),
    meta.lens ? ascii(TAG_LENS_MODEL, meta.lens) : null,
  ])
  const main = keep([
    meta.make ? ascii(TAG_MAKE, meta.make) : null,
    meta.model ? ascii(TAG_MODEL, meta.model) : null,
    short(TAG_ORIENTATION, 1),
    ascii(TAG_SOFTWARE, SOFTWARE),
    when && ascii(TAG_DATETIME, when.date),
    long(TAG_EXIF_IFD, 0),
  ])
  // 주소는 길이만으로 정해진다 → 한 번 재고 다시 쓴다
  const first = layout(main, 8)
  const subAt = 8 + first.size
  const ifd0 = layout(
    main.map((f) => (f.tag === TAG_EXIF_IFD ? long(TAG_EXIF_IFD, subAt) : f)),
    8,
  )
  const exif = layout(sub, subAt)
  const out = new Uint8Array(6 + 8 + ifd0.size + exif.size)
  out.set(HEAD)
  const dv = new DataView(out.buffer, 6)
  dv.setUint16(0, 0x4949)
  dv.setUint16(2, 42, true)
  dv.setUint32(4, 8, true)
  out.set(ifd0.dir, 6 + 8)
  out.set(ifd0.data, 6 + 8 + ifd0.dir.length)
  out.set(exif.dir, 6 + subAt)
  out.set(exif.data, 6 + subAt + exif.dir.length)
  return out
}

/**
 * 내보낼 JPEG 에 넣을 EXIF 본문. 원본 APP1 이 있으면 고쳐 쓰고, 없으면 촬영 정보로 만든다(위치 정보는 쓰지 않는다).
 * 넣을 것이 없으면 null
 */
export function exifFor(source: { exif?: Uint8Array | null; meta?: ExifFields | null }, size: PixelSize, opts: ExifOptions = {}): Uint8Array | null {
  if (source.exif) {
    const patched = patchExif(source.exif, size, opts)
    if (patched) return patched
  }
  return source.meta && hasExifFields(source.meta) ? buildExif(source.meta, size) : null
}

// ───────── JPEG 에 끼워 넣기 ─────────

/** APP1 조각(FFE1 + 길이 + 본문). 본문이 너무 크면 null */
export function app1Segment(body: Uint8Array): Uint8Array | null {
  if (body.length > APP1_MAX) return null
  const seg = new Uint8Array(4 + body.length)
  seg[0] = 0xff
  seg[1] = 0xe1
  seg[2] = ((body.length + 2) >> 8) & 0xff
  seg[3] = (body.length + 2) & 0xff
  seg.set(body, 4)
  return seg
}

/** APP1 을 넣을 자리: SOI 와 JFIF(APP0) 바로 뒤. JPEG 이 아니면 -1 */
export function app1Offset(head: Uint8Array): number {
  if (head.length < 4 || head[0] !== 0xff || head[1] !== 0xd8) return -1
  let p = 2
  while (p + 4 <= head.length && head[p] === 0xff && head[p + 1] === 0xe0) p += 2 + ((head[p + 2] << 8) | head[p + 3])
  return p <= head.length ? p : -1
}

/** JPEG 바이트에 EXIF 를 넣은 새 바이트. 넣지 못하면 받은 그대로 */
export function insertExif(jpeg: Uint8Array, body: Uint8Array): Uint8Array {
  const seg = app1Segment(body)
  const at = app1Offset(jpeg.subarray(0, Math.min(jpeg.length, 256)))
  if (!seg || at < 0) return jpeg
  const out = new Uint8Array(jpeg.length + seg.length)
  out.set(jpeg.subarray(0, at))
  out.set(seg, at)
  out.set(jpeg.subarray(at), at + seg.length)
  return out
}
