// RAW 그릇 훑기 — 내장 JPEG · 방향 · 원본 크기. TIFF 계열(NEF CR2 ARW DNG PEF ORF RW2 …) · RAF · CR3
// 화소는 풀지 않는다. 머리 구조만 읽으므로 수십 MB 파일도 몇 ms.

export interface EmbeddedJpeg {
  offset: number
  length: number
  width: number
  height: number
}

export interface ContainerInfo {
  jpegs: EmbeddedJpeg[]
  /** EXIF 방향 1..8. 모르면 1 */
  orientation: number
  /** 센서 원본 크기(방향 잡기 전). 모르면 0 */
  rawWidth: number
  rawHeight: number
  make?: string
  model?: string
}

export interface JpegInfo {
  width: number
  height: number
  /** SOF 종류: 0 기본 · 1 확장 · 2 점진 · 3 무손실 … */
  sof: number
}

const MAX_IFDS = 48
const MAX_ENTRIES = 1024
const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4]

/** JPEG 머리에서 크기와 SOF 종류. JPEG 이 아니면 null */
export function jpegInfo(u8: Uint8Array, offset: number, limit = u8.length): JpegInfo | null {
  const end = Math.min(limit, u8.length)
  if (offset + 4 > end || u8[offset] !== 0xff || u8[offset + 1] !== 0xd8 || u8[offset + 2] !== 0xff) return null
  let p = offset + 2
  while (p + 4 <= end) {
    if (u8[p] !== 0xff) return null
    const m = u8[p + 1]
    if (m === 0xff) {
      p++
      continue
    }
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) {
      p += 2
      continue
    }
    if (m === 0xd9 || m === 0xda) return null
    const len = (u8[p + 2] << 8) | u8[p + 3]
    if (len < 2) return null
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      if (p + 9 > end) return null
      return { height: (u8[p + 5] << 8) | u8[p + 6], width: (u8[p + 7] << 8) | u8[p + 8], sof: m - 0xc0 }
    }
    p += 2 + len
  }
  return null
}

/** JPEG 끝(EOI 다음) 위치. 못 찾으면 -1 */
export function jpegEnd(u8: Uint8Array, offset: number, limit = u8.length): number {
  const end = Math.min(limit, u8.length)
  let p = offset + 2
  // 머리 구간
  while (p + 4 <= end) {
    if (u8[p] !== 0xff) return -1
    const m = u8[p + 1]
    if (m === 0xff) {
      p++
      continue
    }
    if (m === 0xd9) return p + 2
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) {
      p += 2
      continue
    }
    const len = (u8[p + 2] << 8) | u8[p + 3]
    p += 2 + len
    if (m === 0xda) break
  }
  // 압축 자료: FF 뒤 00 · RSTn 은 자료, 그 밖은 표지
  while (p < end) {
    const i = u8.indexOf(0xff, p)
    if (i < 0 || i + 1 >= end) return -1
    const m = u8[i + 1]
    if (m === 0x00 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) {
      p = i + (m === 0xff ? 1 : 2)
      continue
    }
    if (m === 0xd9) return i + 2
    if (i + 4 > end) return -1
    p = i + 2 + ((u8[i + 2] << 8) | u8[i + 3])
  }
  return -1
}

/** JPEG 의 APP1(EXIF) 본문("Exif\0\0" 포함). 없으면 undefined */
export function jpegApp1(u8: Uint8Array, offset = 0): Uint8Array | undefined {
  if (u8[offset] !== 0xff || u8[offset + 1] !== 0xd8) return undefined
  let p = offset + 2
  while (p + 4 <= u8.length) {
    if (u8[p] !== 0xff) return undefined
    const m = u8[p + 1]
    if (m === 0xff) {
      p++
      continue
    }
    if (m === 0xda || m === 0xd9) return undefined
    const len = (u8[p + 2] << 8) | u8[p + 3]
    if (m === 0xe1 && len >= 8 && u8[p + 4] === 0x45 && u8[p + 5] === 0x78 && u8[p + 6] === 0x69 && u8[p + 7] === 0x66 && u8[p + 8] === 0 && u8[p + 9] === 0) {
      return u8.subarray(p + 4, Math.min(p + 2 + len, u8.length))
    }
    p += 2 + len
  }
  return undefined
}

/** JPEG 자신의 EXIF 방향(1..8). 없으면 0 */
export function jpegOrientation(u8: Uint8Array, offset = 0): number {
  const app1 = jpegApp1(u8, offset)
  if (!app1 || app1.length < 14) return 0
  const dv = new DataView(app1.buffer, app1.byteOffset + 6, app1.length - 6)
  const le = dv.getUint16(0) === 0x4949
  if (!le && dv.getUint16(0) !== 0x4d4d) return 0
  const ifd = dv.getUint32(4, le)
  if (ifd + 2 > dv.byteLength) return 0
  const n = dv.getUint16(ifd, le)
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12
    if (e + 12 > dv.byteLength) return 0
    if (dv.getUint16(e, le) === 0x0112) {
      const v = dv.getUint16(e + 8, le)
      return v >= 1 && v <= 8 ? v : 0
    }
  }
  return 0
}

interface Entry {
  type: number
  count: number
  /** 값이 놓인 절대 위치 */
  pos: number
}

class Scan {
  readonly dv: DataView
  readonly u8: Uint8Array
  readonly out: ContainerInfo = { jpegs: [], orientation: 1, rawWidth: 0, rawHeight: 0 }
  private readonly seen = new Set<number>()
  private ifds = 0
  private gotOrientation = false

  constructor(buf: ArrayBuffer) {
    this.dv = new DataView(buf)
    this.u8 = new Uint8Array(buf)
  }

  addJpeg(offset: number, length: number): void {
    if (offset <= 0 || length < 64 || offset + 4 > this.u8.length) return
    const len = Math.min(length, this.u8.length - offset)
    if (this.out.jpegs.some((j) => j.offset === offset)) return
    const info = jpegInfo(this.u8, offset, offset + len)
    // 무손실(SOF3 — 원본 자료)은 미리보기가 아니다
    if (!info || info.sof > 2 || info.width < 32 || info.height < 32) return
    this.out.jpegs.push({ offset, length: len, width: info.width, height: info.height })
  }

  private num(e: Entry, le: boolean, i = 0): number {
    const size = TYPE_SIZE[e.type] ?? 0
    const p = e.pos + i * size
    if (i >= e.count || size === 0 || p + size > this.dv.byteLength) return 0
    switch (e.type) {
      case 1:
      case 7:
        return this.dv.getUint8(p)
      case 3:
        return this.dv.getUint16(p, le)
      case 4:
      case 13:
        return this.dv.getUint32(p, le)
      case 8:
        return this.dv.getInt16(p, le)
      case 9:
        return this.dv.getInt32(p, le)
      default:
        return 0
    }
  }

  private text(e: Entry): string {
    let s = ''
    for (let i = 0; i < e.count && e.pos + i < this.u8.length; i++) {
      const c = this.u8[e.pos + i]
      if (c === 0) break
      s += String.fromCharCode(c)
    }
    return s.trim()
  }

  private readIfd(base: number, off: number, le: boolean): { tags: Map<number, Entry>; next: number } | null {
    const at = base + off
    if (off <= 0 || at + 2 > this.dv.byteLength || this.seen.has(at) || this.ifds >= MAX_IFDS) return null
    this.seen.add(at)
    this.ifds++
    const n = this.dv.getUint16(at, le)
    if (n === 0 || n > MAX_ENTRIES || at + 2 + n * 12 > this.dv.byteLength) return null
    const tags = new Map<number, Entry>()
    for (let i = 0; i < n; i++) {
      const p = at + 2 + i * 12
      const tag = this.dv.getUint16(p, le)
      const type = this.dv.getUint16(p + 2, le)
      const count = this.dv.getUint32(p + 4, le)
      const bytes = (TYPE_SIZE[type] ?? 0) * count
      const pos = bytes <= 4 ? p + 8 : base + this.dv.getUint32(p + 8, le)
      if (bytes === 0 || pos + bytes > this.dv.byteLength) continue
      tags.set(tag, { type, count, pos })
    }
    const nextAt = at + 2 + n * 12
    return { tags, next: nextAt + 4 <= this.dv.byteLength ? this.dv.getUint32(nextAt, le) : 0 }
  }

  /** IFD 사슬을 따라간다. base = 오프셋 기준점(메이커노트 · CR3 상자 안 TIFF 는 0 이 아니다) */
  walk(base: number, first: number, le: boolean, top: boolean): void {
    let off = first
    let index = 0
    while (off > 0) {
      const ifd = this.readIfd(base, off, le)
      if (!ifd) return
      const t = ifd.tags
      const get = (tag: number): number => {
        const e = t.get(tag)
        return e ? this.num(e, le) : 0
      }
      if (top && index === 0) {
        const o = get(0x0112)
        if (!this.gotOrientation && o >= 1 && o <= 8) {
          this.out.orientation = o
          this.gotOrientation = true
        }
        const make = t.get(0x010f)
        const model = t.get(0x0110)
        if (make && !this.out.make) this.out.make = this.text(make)
        if (model && !this.out.model) this.out.model = this.text(model)
      }
      const w = get(0x0100)
      const h = get(0x0101)
      const comp = get(0x0103)
      const photo = get(0x0106)
      // JPEGInterchangeFormat 짝
      const jo = t.get(0x0201)
      const jl = t.get(0x0202)
      if (jo && jl) this.addJpeg(base + this.num(jo, le), this.num(jl, le))
      // 줄 묶음 하나짜리 JPEG(DNG 미리보기 · CR2 IFD0)
      const so = t.get(0x0111)
      const sc = t.get(0x0117)
      if ((comp === 6 || comp === 7) && so && sc && so.count === 1) this.addJpeg(base + this.num(so, le), this.num(sc, le))
      // 파나소닉 JpgFromRaw
      const pj = t.get(0x002e)
      if (pj && pj.count > 64) this.addJpeg(pj.pos, pj.count)
      // 센서 원본 크기: CFA 이거나 JPEG 이 아닌 가장 큰 IFD
      const isCfa = photo === 32803 || photo === 34892
      if (w > 0 && h > 0 && (isCfa || (comp !== 6 && comp !== 7 && get(0x00fe) === 0)) && w * h > this.out.rawWidth * this.out.rawHeight) {
        this.out.rawWidth = w
        this.out.rawHeight = h
      }
      const subs = t.get(0x014a)
      if (subs) for (let i = 0; i < Math.min(subs.count, 16); i++) this.walk(base, this.num(subs, le, i), le, false)
      const exif = t.get(0x8769)
      if (exif) this.walk(base, this.num(exif, le), le, false)
      const mn = t.get(0x927c)
      if (mn) this.makerNote(mn)
      // 니콘 메이커노트 PreviewIFD
      const pv = t.get(0x0011)
      if (pv && base > 0 && pv.type === 4) this.walk(base, this.num(pv, le), le, false)
      off = ifd.next
      index++
    }
  }

  private makerNote(e: Entry): void {
    const p = e.pos
    const u8 = this.u8
    // "Nikon\0" + 버전 4바이트 + 자기 TIFF 머리
    if (e.count > 18 && u8[p] === 0x4e && u8[p + 1] === 0x69 && u8[p + 2] === 0x6b && u8[p + 3] === 0x6f && u8[p + 4] === 0x6e && u8[p + 5] === 0) {
      const base = p + 10
      const bo = this.dv.getUint16(base)
      if (bo !== 0x4949 && bo !== 0x4d4d) return
      const le = bo === 0x4949
      this.walk(base, this.dv.getUint32(base + 4, le), le, false)
    }
  }
}

const fourcc = (u8: Uint8Array, p: number): string => String.fromCharCode(u8[p], u8[p + 1], u8[p + 2], u8[p + 3])

/** ISO BMFF 상자를 차례로 넘긴다 */
function eachBox(dv: DataView, u8: Uint8Array, start: number, end: number, fn: (type: string, body: number, bodyEnd: number) => void): void {
  let p = start
  let guard = 0
  while (p + 8 <= end && guard++ < 4096) {
    let size = dv.getUint32(p)
    let head = 8
    if (size === 1) {
      if (p + 16 > end) return
      size = dv.getUint32(p + 8) * 4294967296 + dv.getUint32(p + 12)
      head = 16
    } else if (size === 0) size = end - p
    if (size < head || p + size > end) return
    fn(fourcc(u8, p + 4), p + head, p + size)
    p += size
  }
}

function scanCr3(s: Scan): void {
  const { dv, u8 } = s
  const tiffAt = (body: number, top: boolean): void => {
    const bo = dv.getUint16(body)
    if (bo !== 0x4949 && bo !== 0x4d4d) return
    const le = bo === 0x4949
    s.walk(body, dv.getUint32(body + 4, le), le, top)
  }
  const firstJpegIn = (from: number, to: number): void => {
    for (let p = from; p + 3 < to && p < from + 64; p++) {
      if (u8[p] === 0xff && u8[p + 1] === 0xd8 && u8[p + 2] === 0xff) {
        s.addJpeg(p, to - p)
        return
      }
    }
  }
  eachBox(dv, u8, 0, u8.length, (type, body, bodyEnd) => {
    if (type === 'moov') {
      eachBox(dv, u8, body, bodyEnd, (t2, b2, e2) => {
        if (t2 === 'uuid') {
          eachBox(dv, u8, b2 + 16, e2, (t3, b3, e3) => {
            if (t3 === 'CMT1') tiffAt(b3, true)
            else if (t3 === 'THMB') firstJpegIn(b3, e3)
          })
        } else if (t2 === 'trak') {
          // 첫 표본이 JPEG 인 트랙(원본 크기 JPEG)
          let size = 0
          let offset = 0
          const dive = (from: number, to: number): void =>
            eachBox(dv, u8, from, to, (t, b, e) => {
              if (t === 'mdia' || t === 'minf' || t === 'stbl') dive(b, e)
              else if (t === 'stsz' && b + 12 <= e) size = dv.getUint32(b + 4) || (b + 16 <= e ? dv.getUint32(b + 12) : 0)
              else if (t === 'co64' && b + 16 <= e) offset = dv.getUint32(b + 8) * 4294967296 + dv.getUint32(b + 12)
              else if (t === 'stco' && b + 12 <= e) offset = dv.getUint32(b + 8)
            })
          dive(b2, e2)
          if (size > 0 && offset > 0) s.addJpeg(offset, size)
        }
      })
    } else if (type === 'uuid') {
      // 미리보기 상자(PRVW)
      eachBox(dv, u8, body + 24, bodyEnd, (t3, b3, e3) => {
        if (t3 === 'PRVW') firstJpegIn(b3, e3)
      })
    }
  })
}

/** 구조로 못 찾았을 때: JPEG 시작 표지를 훑어 가장 큰 것들을 고른다 */
function scanLoose(s: Scan, max = 6): void {
  const u8 = s.u8
  let p = 0
  let found = 0
  while (found < max) {
    const i = u8.indexOf(0xd8, p)
    if (i < 1 || i + 2 >= u8.length) return
    if (u8[i - 1] !== 0xff || u8[i + 1] !== 0xff) {
      p = i + 1
      continue
    }
    const start = i - 1
    const info = jpegInfo(u8, start)
    if (!info || info.sof > 2 || info.width < 160 || info.height < 120) {
      p = i + 1
      continue
    }
    const end = jpegEnd(u8, start)
    if (end < 0) {
      p = i + 1
      continue
    }
    s.out.jpegs.push({ offset: start, length: end - start, width: info.width, height: info.height })
    found++
    p = end
  }
}

/** 파일 전체 버퍼에서 내장 JPEG 목록 · 방향 · 원본 크기 */
export function scanContainer(buf: ArrayBuffer): ContainerInfo {
  const s = new Scan(buf)
  const { dv, u8 } = s
  if (u8.length < 16) return s.out
  try {
    const bo = dv.getUint16(0)
    const magic = bo === 0x4949 ? dv.getUint16(2, true) : dv.getUint16(2, false)
    if ((bo === 0x4949 || bo === 0x4d4d) && (magic === 42 || magic === 0x4f52 || magic === 0x5352 || magic === 0x55)) {
      const le = bo === 0x4949
      s.walk(0, dv.getUint32(4, le), le, true)
    } else if (fourcc(u8, 0) === 'FUJI') {
      s.addJpeg(dv.getUint32(84), dv.getUint32(88))
    } else if (fourcc(u8, 4) === 'ftyp') {
      scanCr3(s)
    }
  } catch {
    // 깨진 머리 — 아래 훑기로
  }
  if (s.out.jpegs.length === 0) {
    try {
      scanLoose(s)
    } catch {
      // 없음
    }
  }
  s.out.jpegs.sort((a, b) => a.width * a.height - b.width * b.height)
  return s.out
}

/** 긴 변이 minEdge 이상인 가장 작은 것. 없으면 가장 큰 것 */
export function pickJpeg(jpegs: EmbeddedJpeg[], minEdge: number): EmbeddedJpeg | undefined {
  if (jpegs.length === 0) return undefined
  const sorted = [...jpegs].sort((a, b) => a.width * a.height - b.width * b.height)
  return sorted.find((j) => Math.max(j.width, j.height) >= minEdge) ?? sorted[sorted.length - 1]
}

/** EXIF 방향 → 가로세로가 바뀌는가 */
export const orientationSwaps = (o: number): boolean => o >= 5 && o <= 8
