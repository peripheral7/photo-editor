import exifr from 'exifr'
import { describe, expect, it } from 'vitest'
import { jpegApp1 } from '../../src/decode/container'
import { APP1_MAX, SOFTWARE, app1Offset, app1Segment, buildExif, exifDateParts, exifFor, hasExifFields, insertExif, patchExif, toRational } from '../../src/export/exif'

// 타입 묶음(@types/node) 없이 돌도록 이름을 이어 붙여 부른다
const fs: { readFileSync(path: URL): Uint8Array } = await import(/* @vite-ignore */ 'node:' + 'fs')
const EXIF_JPG = new Uint8Array(fs.readFileSync(new URL('../decode/assets/exif.jpg', import.meta.url)))
const PLAIN_JPG = new Uint8Array(fs.readFileSync(new URL('../assets/scene.jpg', import.meta.url)))

const OPTS = { tiff: true, ifd0: true, exif: true, gps: false, interop: false, ifd1: true, translateValues: false, reviveValues: false, mergeOutput: false } as never

const read = (jpeg: Uint8Array): Promise<Record<string, Record<string, unknown>>> => exifr.parse(jpeg, OPTS)

const META = { make: 'NIKON CORPORATION', model: 'NIKON Z 7', lens: 'NIKKOR Z 24-70mm f/4 S', iso: 800, shutter: 1 / 250, aperture: 5.6, focalLength: 38.5, takenAt: '2026-01-03T17:42:09+09:00' }

describe('분수 · 시각', () => {
  it('셔터는 1/N 꼴', () => {
    expect(toRational(1 / 250, 'unit')).toEqual([1, 250])
    expect(toRational(0.008, 'unit')).toEqual([1, 125])
    expect(toRational(1 / 8000, 'unit')).toEqual([1, 8000])
    expect(toRational(0.3, 'unit')).toEqual([3, 10])
    expect(toRational(2.5, 'unit')).toEqual([5, 2])
    expect(toRational(30, 'unit')).toEqual([30, 1])
  })
  it('조리개 · 초점거리', () => {
    expect(toRational(5.6)).toEqual([28, 5])
    expect(toRational(1.8)).toEqual([9, 5])
    expect(toRational(38.5)).toEqual([77, 2])
    expect(toRational(0)).toEqual([0, 1])
  })
  it('ISO 8601 → EXIF 시각', () => {
    expect(exifDateParts('2026-05-17T14:23:05')).toEqual({ date: '2026:05:17 14:23:05', offset: null })
    expect(exifDateParts('2026-05-17T14:23:05+09:00')).toEqual({ date: '2026:05:17 14:23:05', offset: '+09:00' })
    expect(exifDateParts('2026-05-17T14:23:05.123Z')).toEqual({ date: '2026:05:17 14:23:05', offset: '+00:00' })
    expect(exifDateParts('yesterday')).toBeNull()
    expect(exifDateParts(undefined)).toBeNull()
  })
})

describe('새 EXIF(RAW)', () => {
  it('촬영 정보를 exifr 로 되읽는다', async () => {
    const body = buildExif(META, { width: 4000, height: 2667 })
    const out = insertExif(PLAIN_JPG, body)
    expect(out.length).toBe(PLAIN_JPG.length + body.length + 4)
    const t = await read(out)
    expect(t.ifd0.Make).toBe('NIKON CORPORATION')
    expect(t.ifd0.Model).toBe('NIKON Z 7')
    expect(t.ifd0.Orientation).toBe(1)
    expect(t.ifd0.Software).toBe(SOFTWARE)
    expect(t.ifd0.ModifyDate).toBe('2026:01:03 17:42:09')
    expect(t.exif.ISO).toBe(800)
    expect(t.exif.ExposureTime).toBeCloseTo(1 / 250, 9)
    expect(t.exif.FNumber).toBeCloseTo(5.6, 9)
    expect(t.exif.FocalLength).toBeCloseTo(38.5, 9)
    expect(t.exif.DateTimeOriginal).toBe('2026:01:03 17:42:09')
    expect(t.exif.OffsetTimeOriginal).toBe('+09:00')
    expect(t.exif.LensModel).toBe('NIKKOR Z 24-70mm f/4 S')
    expect(t.exif.ColorSpace).toBe(1)
    expect(t.exif.ExifImageWidth).toBe(4000)
    expect(t.exif.ExifImageHeight).toBe(2667)
    expect(t.ifd1).toBeUndefined()
  })

  it('exifr 기본 읽기(값 풀이)로도 맞다', async () => {
    const t = await exifr.parse(insertExif(PLAIN_JPG, buildExif(META, { width: 100, height: 50 })))
    expect(t.Make).toBe('NIKON CORPORATION')
    expect(t.ISO).toBe(800)
    expect(t.DateTimeOriginal).toBeInstanceOf(Date)
    expect(t.LensModel).toBe('NIKKOR Z 24-70mm f/4 S')
  })

  it('빠진 값은 쓰지 않는다', async () => {
    const t = await read(insertExif(PLAIN_JPG, buildExif({ model: 'X100' }, { width: 10, height: 10 })))
    expect(t.ifd0.Model).toBe('X100')
    expect(t.ifd0.Make).toBeUndefined()
    expect(t.exif.ISO).toBeUndefined()
    expect(t.exif.ExposureTime).toBeUndefined()
    expect(t.exif.DateTimeOriginal).toBeUndefined()
    expect(t.exif.ColorSpace).toBe(1)
  })

  it('아주 높은 감도 · 아스키 밖 글자', async () => {
    const t = await read(insertExif(PLAIN_JPG, buildExif({ make: '카메라 Co', iso: 204800 }, { width: 10, height: 10 })))
    expect(t.exif.ISO).toBe(65535)
    expect(t.exif.ISOSpeed).toBe(204800)
    expect(t.ifd0.Make).toBe('??? Co')
  })

  it('넣을 정보가 없으면 만들지 않는다', () => {
    expect(hasExifFields({})).toBe(false)
    expect(hasExifFields(null)).toBe(false)
    expect(hasExifFields({ iso: 0, takenAt: 'x' })).toBe(false)
    expect(hasExifFields({ iso: 100 })).toBe(true)
    expect(exifFor({ meta: {} }, { width: 1, height: 1 })).toBeNull()
    expect(exifFor({ meta: { iso: 100 } }, { width: 1, height: 1 })).not.toBeNull()
    expect(exifFor({}, { width: 1, height: 1 })).toBeNull()
  })
})

describe('원본 EXIF 고쳐 쓰기(JPEG · HEIC)', () => {
  const app1 = jpegApp1(EXIF_JPG) as Uint8Array

  it('시험 파일은 방향 6', async () => {
    expect(app1).toBeDefined()
    expect((await read(EXIF_JPG)).ifd0.Orientation).toBe(6)
  })

  it('방향만 1 로, 나머지는 그대로', async () => {
    const body = patchExif(app1, { width: 450, height: 300 }) as Uint8Array
    expect(body).not.toBeNull()
    expect(body.length).toBe(app1.length)
    // 원본은 건드리지 않는다
    expect((await read(EXIF_JPG)).ifd0.Orientation).toBe(6)
    const t = await read(insertExif(PLAIN_JPG, body))
    expect(t.ifd0.Orientation).toBe(1)
    expect(t.ifd0.Make).toBe('Hyeonsang')
    expect(t.ifd0.Model).toBe('Test Cam J')
    expect(t.exif.ISO).toBe(400)
    expect(t.exif.ExposureTime).toBeCloseTo(1 / 125, 9)
    expect(t.exif.FNumber).toBe(4)
    expect(t.exif.FocalLength).toBe(24)
    expect(t.exif.DateTimeOriginal).toBe('2026:05:17 14:23:05')
    expect(t.exif.LensModel).toBe('Test 24mm F4')
  })

  it('원본 APP1 이 있으면 그것을 쓴다', async () => {
    const body = exifFor({ exif: app1, meta: { make: 'Other' } }, { width: 450, height: 300 }) as Uint8Array
    expect((await read(insertExif(PLAIN_JPG, body))).ifd0.Make).toBe('Hyeonsang')
  })

  it('화소 크기 · 색 공간 · 옛 썸네일', async () => {
    // 만든 EXIF 뒤에 IFD1 + 썸네일을 붙인 모양
    const base = buildExif({ ...META }, { width: 6000, height: 4000 })
    const tiffLen = base.length - 6
    const thumb = PLAIN_JPG.subarray(0, 3000)
    const withThumb = new Uint8Array(base.length + 2 + 3 * 12 + 4 + thumb.length)
    withThumb.set(base)
    const dv = new DataView(withThumb.buffer, 6)
    const ifd1 = tiffLen
    dv.setUint16(ifd1, 3, true)
    const entry = (i: number, tag: number, type: number, value: number): void => {
      const e = ifd1 + 2 + i * 12
      dv.setUint16(e, tag, true)
      dv.setUint16(e + 2, type, true)
      dv.setUint32(e + 4, 1, true)
      if (type === 3) dv.setUint16(e + 8, value, true)
      else dv.setUint32(e + 8, value, true)
    }
    const thumbAt = ifd1 + 2 + 3 * 12 + 4
    entry(0, 0x0103, 3, 6)
    entry(1, 0x0201, 4, thumbAt)
    entry(2, 0x0202, 4, thumb.length)
    withThumb.set(thumb, 6 + thumbAt)
    // IFD0 의 다음 IFD 주소 + 방향 3 + AdobeRGB(2)
    const n0 = dv.getUint16(8, true)
    dv.setUint32(8 + 2 + n0 * 12, ifd1, true)
    for (let i = 0; i < n0; i++) if (dv.getUint16(10 + i * 12, true) === 0x0112) dv.setUint16(10 + i * 12 + 8, 3, true)
    const before = await read(insertExif(PLAIN_JPG, withThumb))
    expect(before.ifd0.Orientation).toBe(3)
    expect(before.ifd1.ThumbnailLength).toBe(3000)

    const body = patchExif(withThumb, { width: 1080, height: 1350 }) as Uint8Array
    expect(body.length).toBe(base.length)
    const t = await read(insertExif(PLAIN_JPG, body))
    expect(t.ifd0.Orientation).toBe(1)
    expect(t.ifd1).toBeUndefined()
    expect(t.exif.ExifImageWidth).toBe(1080)
    expect(t.exif.ExifImageHeight).toBe(1350)
    expect(t.exif.ColorSpace).toBe(1)
    expect(t.exif.LensModel).toBe(META.lens)
    expect(t.exif.ISO).toBe(800)
  })

  it('빅 엔디언 TIFF 도 고친다', async () => {
    // II → MM 으로 뒤집은 가장 작은 IFD0(방향 8)
    const tiff = new Uint8Array(8 + 2 + 12 + 4)
    const dv = new DataView(tiff.buffer)
    dv.setUint16(0, 0x4d4d)
    dv.setUint16(2, 42)
    dv.setUint32(4, 8)
    dv.setUint16(8, 1)
    dv.setUint16(10, 0x0112)
    dv.setUint16(12, 3)
    dv.setUint32(14, 1)
    dv.setUint16(18, 8)
    const app = new Uint8Array(6 + tiff.length)
    app.set([0x45, 0x78, 0x69, 0x66, 0, 0])
    app.set(tiff, 6)
    expect((await read(insertExif(PLAIN_JPG, app))).ifd0.Orientation).toBe(8)
    const body = patchExif(app, { width: 10, height: 10 }) as Uint8Array
    expect((await read(insertExif(PLAIN_JPG, body))).ifd0.Orientation).toBe(1)
  })

  it('모양이 이상하면 null → 촬영 정보로 새로 만든다', async () => {
    expect(patchExif(new Uint8Array([1, 2, 3]), { width: 1, height: 1 })).toBeNull()
    const junk = new Uint8Array(40)
    junk.set([0x45, 0x78, 0x69, 0x66, 0, 0, 0x49, 0x49, 0x2a, 0, 0xff, 0xff, 0xff, 0x7f])
    expect(patchExif(junk, { width: 1, height: 1 })).toBeNull()
    const body = exifFor({ exif: junk, meta: { model: 'Fallback' } }, { width: 1, height: 1 }) as Uint8Array
    expect((await read(insertExif(PLAIN_JPG, body))).ifd0.Model).toBe('Fallback')
  })
})

describe('JPEG 에 끼워 넣기', () => {
  it('SOI 와 JFIF 뒤에 넣는다', () => {
    const at = app1Offset(PLAIN_JPG.subarray(0, 64))
    expect(PLAIN_JPG[2]).toBe(0xff)
    expect(PLAIN_JPG[3]).toBe(0xe0)
    expect(at).toBe(2 + 2 + ((PLAIN_JPG[4] << 8) | PLAIN_JPG[5]))
    const out = insertExif(PLAIN_JPG, buildExif({ iso: 100 }, { width: 1, height: 1 }))
    expect(out[at]).toBe(0xff)
    expect(out[at + 1]).toBe(0xe1)
    expect(Array.from(out.subarray(0, at))).toEqual(Array.from(PLAIN_JPG.subarray(0, at)))
    expect(jpegApp1(out)).toBeDefined()
  })

  it('JFIF 가 없으면 SOI 바로 뒤', () => {
    expect(app1Offset(new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 4, 0, 0]))).toBe(2)
  })

  it('JPEG 이 아니거나 너무 크면 그대로 둔다', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])
    expect(app1Offset(png)).toBe(-1)
    expect(insertExif(png, buildExif({ iso: 100 }, { width: 1, height: 1 }))).toBe(png)
    expect(app1Segment(new Uint8Array(APP1_MAX + 1))).toBeNull()
    expect(app1Segment(new Uint8Array(APP1_MAX))?.length).toBe(APP1_MAX + 4)
    expect(insertExif(PLAIN_JPG, new Uint8Array(APP1_MAX + 1))).toBe(PLAIN_JPG)
  })
})
