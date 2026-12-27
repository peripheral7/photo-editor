// 디코드 워커 — 파일 읽기부터 화소까지 여기서 한다(화면 스레드는 멈추지 않는다)
/// <reference lib="webworker" />
import { baseCurve, linearToSrgb } from '../core/color'
import type { DecodedImage, DecodeProgress, ImageMeta, PixelSource } from '../core/types'
import { needsProxy, preparedBuffers, prepareSource, type Prepared } from '../engine/prepare'
import { bitmapLuma, decodeBlob, orientBitmap, rgb8ToBitmap, shrinkBitmap } from './bitmap'
import { convertColor, needsConversion } from './colorspace'
import { jpegApp1, jpegOrientation, orientationSwaps, pickJpeg, scanContainer, type ContainerInfo, type EmbeddedJpeg } from './container'
import type { Percentiles } from './exposure'
import { sniff, type Sniff } from './formats'
import { decodeHeif, heifExifTiff, heifProps } from './heif'
import { readExif, type ExifMeta } from './meta'
import { decodePng16, pngBitDepth } from './png16'
import { DecodeError, type DecodeErrorCode, type WorkerDecodeOptions, type WorkerRequest, type WorkerResponse } from './protocol'
import { openRaw, rawHeapIsLarge, rawLoaded, rawThumbnail, type RawPixels, type RawThumbnail } from './raw'
import { fitEdge, shrinkArea } from './resize'
import { decodeTiff } from './tiff'

const scope = self as unknown as DedicatedWorkerGlobalScope

/** 미리보기로 넘길 내장 JPEG: 긴 변이 이 이상인 가장 작은 것 */
const PREVIEW_MIN_EDGE = 1400
/** 미리보기를 바라지 않을 때 밝기 잣대로만 쓸 내장 JPEG 의 긴 변 */
const STATS_MIN_EDGE = 256
/** 미리보기 비트맵의 긴 변 한도 */
const PREVIEW_MAX_EDGE = 2560
/** EXIF 를 찾으려 읽는 JPEG 머리 크기 */
const APP1_SCAN_BYTES = 256 * 1024
const HEAD_BYTES = 4096

const post = (msg: WorkerResponse, transfer: Transferable[] = []): void => scope.postMessage(msg, transfer)

const transferOf = (img: DecodedImage): Transferable[] => {
  const list: Transferable[] = []
  const p = img.pixels
  if (p.type === 'bitmap') list.push(p.bitmap)
  else if (p.data.buffer instanceof ArrayBuffer) list.push(p.data.buffer)
  if (img.exif && img.exif.buffer instanceof ArrayBuffer) list.push(img.exif.buffer)
  return list
}

const baseMeta = (file: File, format: string): ImageMeta => ({ fileName: file.name, fileSize: file.size, format, width: 0, height: 0, bitDepth: 8 })

const mergeMeta = (meta: ImageMeta, ...parts: (Partial<ImageMeta> | ExifMeta | undefined)[]): ImageMeta => {
  const out = { ...meta } as Record<string, unknown>
  for (const part of parts) {
    if (!part) continue
    for (const [k, v] of Object.entries(part)) if (v !== undefined && v !== null && v !== '') out[k] = v
  }
  return out as unknown as ImageMeta
}

const bitmapImage = (kind: DecodedImage['kind'], bitmap: ImageBitmap, meta: ImageMeta): DecodedImage => ({
  kind,
  width: bitmap.width,
  height: bitmap.height,
  pixels: { type: 'bitmap', bitmap },
  baseExposure: 0,
  whiteLevel: 1,
  meta: meta.width > 0 ? meta : { ...meta, width: bitmap.width, height: bitmap.height },
})

const toError = (err: unknown): { code: DecodeErrorCode; message: string } => {
  if (err instanceof DecodeError) return { code: err.code, message: err.message }
  const message = err instanceof Error ? err.message : String(err)
  if (err instanceof RangeError || /out of memory|allocation/i.test(message)) return { code: 'memory', message }
  if (err instanceof DOMException && (err.name === 'InvalidStateError' || err.name === 'EncodingError')) return { code: 'corrupt', message }
  return { code: 'failed', message }
}

// ───────── 브라우저가 푸는 형식 ─────────

async function decodeBitmapFile(file: File, kind: Sniff, opts: WorkerDecodeOptions, progress: (p: DecodeProgress) => void): Promise<DecodedImage> {
  const meta = baseMeta(file, kind.format)
  progress({ stage: 'decode' })
  if (kind.format === 'PNG') {
    const head = new Uint8Array(await file.slice(0, 64).arrayBuffer())
    if (pngBitDepth(head) === 16) {
      const deep = await decodePng16(new Uint8Array(await file.arrayBuffer())).catch(() => null)
      if (deep) return deepImage('bitmap', deep.data, deep.width, deep.height, deep.channels, deep.color, 65535, { ...meta, bitDepth: 16 }, opts.maxEdge, 1)
    }
  }
  let bmp: ImageBitmap
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image', colorSpaceConversion: 'default' })
  } catch (err) {
    throw new DecodeError('corrupt', err instanceof Error ? err.message : 'cannot decode')
  }
  meta.width = bmp.width
  meta.height = bmp.height
  bmp = await shrinkBitmap(bmp, opts.maxEdge)
  const img = bitmapImage('bitmap', bmp, mergeMeta(meta, await readExif(file)))
  if (kind.format === 'JPEG') {
    const app1 = jpegApp1(new Uint8Array(await file.slice(0, APP1_SCAN_BYTES).arrayBuffer()))
    if (app1) img.exif = app1.slice()
  }
  return img
}

/** 16비트(또는 색 바꿈이 필요한 8비트) 화소 → DecodedImage. 방향 · 줄이기 · 색 공간을 여기서 맞춘다 */
function deepImage(
  kind: DecodedImage['kind'],
  data: Uint16Array | Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  channels: 3 | 4,
  color: Parameters<typeof convertColor>[3],
  srcMax: number,
  meta: ImageMeta,
  maxEdge: number,
  orientation: number,
): DecodedImage {
  let px = data
  let w = width
  let h = height
  const fit = fitEdge(w, h, maxEdge)
  if (fit.shrink) {
    px = shrinkArea(px, w, h, channels, fit.width, fit.height)
    w = fit.width
    h = fit.height
  }
  let baseExposure = 0
  let whiteLevel = 1
  let pixels: PixelSource
  if (px instanceof Uint16Array || needsConversion(color)) {
    const conv = px instanceof Uint16Array && !needsConversion(color) && srcMax === 65535 ? null : convertColor(px, channels, srcMax, color)
    const out = conv ? conv.data : (px as Uint16Array)
    pixels = { type: 'u16', data: out, channels, linear: conv ? conv.linear : false }
    if (conv) {
      baseExposure = conv.baseExposure
      whiteLevel = conv.whiteLevel
    }
  } else if (channels === 4) {
    pixels = { type: 'u8', data: px }
  } else {
    const rgba = new Uint8ClampedArray(w * h * 4)
    for (let i = 0, o = 0; o < rgba.length; i += 3, o += 4) {
      rgba[o] = px[i]
      rgba[o + 1] = px[i + 1]
      rgba[o + 2] = px[i + 2]
      rgba[o + 3] = 255
    }
    pixels = { type: 'u8', data: rgba }
  }
  const turned = orientPixels(pixels, w, h, orientation)
  const swap = orientationSwaps(orientation)
  return {
    kind,
    width: turned.width,
    height: turned.height,
    pixels: turned.pixels,
    baseExposure,
    whiteLevel,
    meta: { ...meta, width: swap ? height : width, height: swap ? width : height },
  }
}

/** 화소 배열을 EXIF 방향대로 돌린다(TIFF — 드물다) */
function orientPixels(pixels: PixelSource, w: number, h: number, o: number): { pixels: PixelSource; width: number; height: number } {
  if (o < 2 || o > 8 || pixels.type === 'bitmap') return { pixels, width: w, height: h }
  const ch = pixels.type === 'u16' ? pixels.channels : 4
  const src = pixels.data
  const swap = o >= 5
  const nw = swap ? h : w
  const nh = swap ? w : h
  const dst = new (src.constructor as { new (n: number): typeof src })(src.length)
  for (let y = 0; y < nh; y++) {
    for (let x = 0; x < nw; x++) {
      // 결과 (x, y) 가 읽을 원본 자리
      let sx = x
      let sy = y
      if (o === 2) sx = w - 1 - x
      else if (o === 3) {
        sx = w - 1 - x
        sy = h - 1 - y
      } else if (o === 4) sy = h - 1 - y
      else if (o === 5) {
        sx = y
        sy = x
      } else if (o === 6) {
        sx = y
        sy = h - 1 - x
      } else if (o === 7) {
        sx = w - 1 - y
        sy = h - 1 - x
      } else if (o === 8) {
        sx = w - 1 - y
        sy = x
      }
      const s = (sy * w + sx) * ch
      const d = (y * nw + x) * ch
      for (let c = 0; c < ch; c++) dst[d + c] = src[s + c]
    }
  }
  const out: PixelSource = pixels.type === 'u16' ? { ...pixels, data: dst as Uint16Array } : { type: 'u8', data: dst as Uint8ClampedArray }
  return { pixels: out, width: nw, height: nh }
}

// ───────── HEIC · TIFF ─────────

/** HEIC 의 EXIF: 촬영 정보 + 내보낼 때 다시 넣을 APP1 본문 */
async function heifExif(bytes: Uint8Array): Promise<{ meta: ExifMeta; app1?: Uint8Array }> {
  const tiff = heifExifTiff(bytes)
  if (!tiff) return { meta: await readExif(bytes) }
  const app1 = new Uint8Array(tiff.length + 6)
  app1.set([0x45, 0x78, 0x69, 0x66, 0, 0])
  app1.set(tiff, 6)
  return { meta: await readExif(tiff.slice()), app1 }
}

async function decodeHeifFile(file: File, kind: Sniff, opts: WorkerDecodeOptions, progress: (p: DecodeProgress) => void): Promise<DecodedImage> {
  const meta = baseMeta(file, kind.format)
  const bytes = new Uint8Array(await file.arrayBuffer())
  const props = heifProps(bytes)
  const exif = await heifExif(bytes)
  progress({ stage: 'decode' })
  const done = (img: DecodedImage): DecodedImage => {
    if (exif.app1) img.exif = exif.app1
    return img
  }
  // 8비트 sRGB 는 브라우저가 풀 수 있으면 그대로(사파리). 10비트 · 넓은 색은 libheif 로 16비트
  if (props.bits <= 8 && !needsConversion(props.color)) {
    try {
      let bmp = await createImageBitmap(file, { imageOrientation: 'from-image', colorSpaceConversion: 'default' })
      meta.width = bmp.width
      meta.height = bmp.height
      bmp = await shrinkBitmap(bmp, opts.maxEdge)
      return done(bitmapImage('heif', bmp, mergeMeta(meta, exif.meta)))
    } catch {
      // 못 푸는 브라우저 — libheif 로
    }
  }
  const img = await decodeHeif(bytes)
  const full = mergeMeta({ ...meta, bitDepth: img.bits > 8 ? 16 : 8 }, exif.meta)
  if (img.pixels.type === 'u8') return done(deepImage('heif', img.pixels.data, img.width, img.height, 4, props.color, 255, full, opts.maxEdge, 1))
  // 이미 sRGB(또는 선형 HDR) 16비트
  let data = img.pixels.data
  let w = img.width
  let h = img.height
  const fit = fitEdge(w, h, opts.maxEdge)
  if (fit.shrink) {
    data = shrinkArea(data, w, h, img.pixels.channels, fit.width, fit.height)
    w = fit.width
    h = fit.height
  }
  return done({
    kind: 'heif',
    width: w,
    height: h,
    pixels: { type: 'u16', data, channels: img.pixels.channels, linear: img.pixels.linear },
    baseExposure: img.pixels.baseExposure,
    whiteLevel: img.pixels.whiteLevel,
    meta: { ...full, width: img.width, height: img.height },
  })
}

async function decodeTiffFile(file: File, kind: Sniff, opts: WorkerDecodeOptions, progress: (p: DecodeProgress) => void): Promise<DecodedImage> {
  const meta = baseMeta(file, kind.family === 'tiff' ? kind.format : 'TIFF')
  progress({ stage: 'decode' })
  const buf = new Uint8Array(await file.arrayBuffer())
  const tiff = await decodeTiff(buf).catch(() => null)
  if (tiff) {
    const full = mergeMeta({ ...meta, bitDepth: tiff.bits }, await readExif(buf))
    return deepImage('bitmap', tiff.data, tiff.width, tiff.height, tiff.channels, tiff.color, tiff.bits === 16 ? 65535 : 255, full, opts.maxEdge, tiff.orientation)
  }
  // 직접 못 푸는 꼴(JPEG 압축 · CMYK …) — 브라우저가 풀면 그것으로
  try {
    let bmp = await createImageBitmap(file, { imageOrientation: 'from-image', colorSpaceConversion: 'default' })
    meta.width = bmp.width
    meta.height = bmp.height
    bmp = await shrinkBitmap(bmp, opts.maxEdge)
    return bitmapImage('bitmap', bmp, mergeMeta(meta, await readExif(buf)))
  } catch {
    throw new DecodeError('unsupported', 'TIFF variant not supported')
  }
}

// ───────── RAW ─────────

const jpegBlob = (buf: ArrayBuffer, j: EmbeddedJpeg): Blob => new Blob([new Uint8Array(buf, j.offset, j.length)], { type: 'image/jpeg' })

/** 내장 JPEG → 비트맵. JPEG 안에 방향이 없으면 그릇의 방향을 쓴다 */
async function embeddedBitmap(buf: ArrayBuffer, j: EmbeddedJpeg, info: ContainerInfo, maxEdge: number): Promise<ImageBitmap> {
  const own = jpegOrientation(new Uint8Array(buf, j.offset, Math.min(j.length, APP1_SCAN_BYTES)))
  return decodeBlob(jpegBlob(buf, j), maxEdge, own > 1 ? 1 : info.orientation)
}

async function thumbBitmap(t: RawThumbnail, maxEdge: number): Promise<ImageBitmap> {
  if (t.format === 'jpeg') {
    const own = jpegOrientation(t.data)
    return decodeBlob(new Blob([t.data as BlobPart], { type: 'image/jpeg' }), maxEdge, own > 1 ? 1 : t.orientation)
  }
  const bmp = await shrinkBitmap(await rgb8ToBitmap(t.data, t.width, t.height), maxEdge)
  return orientBitmap(bmp, t.orientation)
}

async function decodeRawFile(
  file: File,
  kind: Sniff,
  opts: WorkerDecodeOptions,
  progress: (p: DecodeProgress) => void,
  preview: (img: DecodedImage) => void,
): Promise<{ image: DecodedImage; recycle: boolean }> {
  // 파일 버퍼는 LibRaw 가 연 뒤 놓는다(wasm 안에 사본이 있다) — 그 뒤 필요한 조각은 file 에서 다시 읽는다
  let buf: ArrayBuffer | null = await file.arrayBuffer()
  progress({ stage: 'read', ratio: 1 })
  const info = scanContainer(buf)
  const swap = orientationSwaps(info.orientation)
  let meta: ImageMeta = mergeMeta(baseMeta(file, kind.format), {
    make: info.make,
    model: info.model,
    width: swap ? info.rawHeight : info.rawWidth,
    height: swap ? info.rawWidth : info.rawHeight,
  })
  const exif = kind.tiffLike ? await readExif(buf) : {}

  // 1) 내장 JPEG 먼저 — 화면에 바로 띄우고, 기본 밝기를 맞출 잣대로도 쓴다
  let stats: Percentiles | undefined
  let libThumb: RawThumbnail | undefined
  progress({ stage: 'preview' })
  try {
    let bmp: ImageBitmap | undefined
    const pick = pickJpeg(info.jpegs, opts.wantPreview ? PREVIEW_MIN_EDGE : STATS_MIN_EDGE)
    if (pick) bmp = await embeddedBitmap(buf, pick, info, PREVIEW_MAX_EDGE)
    else {
      libThumb = await rawThumbnail(new Uint8Array(buf))
      if (libThumb) {
        bmp = await thumbBitmap(libThumb, PREVIEW_MAX_EDGE)
        meta = mergeMeta(meta, libThumb.meta, { width: libThumb.rawWidth, height: libThumb.rawHeight })
      }
    }
    if (bmp) {
      stats = bitmapLuma(bmp)
      if (opts.wantPreview) preview(bitmapImage('raw', bmp, mergeMeta(meta, exif)))
      else bmp.close()
    }
  } catch {
    // 미리보기 없이 계속
  }

  // 2) 원본
  progress({ stage: 'decode' })
  try {
    let px: RawPixels
    try {
      const session = await openRaw(new Uint8Array(buf), { half: opts.half, maxEdge: opts.maxEdge })
      buf = null
      px = session.develop(stats)
    } catch (err) {
      // 메모리가 모자라면 반 크기로 한 번 더(휴대폰 · 아주 큰 센서)
      if (!(err instanceof DecodeError) || err.code !== 'memory' || opts.half) throw err
      buf = null
      const session = await openRaw(new Uint8Array(await file.arrayBuffer()), { half: true, maxEdge: opts.maxEdge })
      px = session.develop(stats)
    }
    meta = mergeMeta(meta, px.meta, exif, { width: px.fullWidth, height: px.fullHeight, bitDepth: 16 as const })
    const image: DecodedImage = {
      kind: 'raw',
      width: px.width,
      height: px.height,
      pixels: { type: 'u16', data: px.data, channels: 3, linear: true, ...(px.black > 0 ? { black: px.black } : {}) },
      baseExposure: px.exposure.baseExposure,
      whiteLevel: px.exposure.whiteLevel,
      meta,
    }
    return { image, recycle: rawHeapIsLarge() }
  } catch (err) {
    // 3) 못 풀면 내장 JPEG 로 대신(가장 큰 것)
    const fail = toError(err)
    buf = null
    try {
      let bmp: ImageBitmap | undefined
      const big = info.jpegs[info.jpegs.length - 1]
      if (big) bmp = await embeddedBitmap(await file.arrayBuffer(), big, info, opts.maxEdge)
      else {
        libThumb ??= await rawThumbnail(new Uint8Array(await file.arrayBuffer()))
        if (libThumb) bmp = await thumbBitmap(libThumb, opts.maxEdge)
      }
      if (bmp) {
        const image = bitmapImage('raw', bmp, mergeMeta(meta, libThumb?.meta, exif))
        image.previewOnly = true
        return { image, recycle: rawHeapIsLarge() }
      }
    } catch {
      // 미리보기도 못 풀었다
    }
    // TIFF 머리인데 RAW 가 아니었을 수 있다(확장자 없는 일반 TIFF)
    if (kind.tiffLike && fail.code === 'unsupported') {
      const tiff = await decodeTiffFile(file, kind, opts, progress).catch(() => null)
      if (tiff) return { image: tiff, recycle: false }
    }
    throw new DecodeError(fail.code, fail.message)
  }
}

// ───────── 작은 그림 ─────────

/** 선형 16비트 RGB → 기본 톤을 입힌 8비트 비트맵(내장 JPEG 이 없는 RAW 의 작은 그림) */
async function linearToBitmap(data: Uint16Array, w: number, h: number, channels: number, baseExposure: number, whiteLevel: number, black = 0): Promise<ImageBitmap> {
  const lut = new Uint8Array(4096)
  const gain = Math.pow(2, baseExposure)
  // 0점(black) 아래는 0
  const b = black / 65535
  for (let i = 0; i < lut.length; i++) lut[i] = Math.round(linearToSrgb(baseCurve((Math.max(0, i / (lut.length - 1) - b) / (1 - b)) * gain, whiteLevel)) * 255)
  const rgba = new Uint8ClampedArray(w * h * 4)
  for (let i = 0, o = 0; o < rgba.length; i += channels, o += 4) {
    rgba[o] = lut[data[i] >> 4]
    rgba[o + 1] = lut[data[i + 1] >> 4]
    rgba[o + 2] = lut[data[i + 2] >> 4]
    rgba[o + 3] = 255
  }
  return createImageBitmap(new ImageData(rgba, w, h))
}

async function imageToBitmap(img: DecodedImage): Promise<ImageBitmap> {
  const p = img.pixels
  if (p.type === 'bitmap') return p.bitmap
  if (p.type === 'u8') return createImageBitmap(new ImageData(new Uint8ClampedArray(p.data.buffer as ArrayBuffer, p.data.byteOffset, p.data.length), img.width, img.height))
  if (p.linear) return linearToBitmap(p.data, img.width, img.height, p.channels, img.baseExposure, img.whiteLevel, p.black ?? 0)
  const rgba = new Uint8ClampedArray(img.width * img.height * 4)
  for (let i = 0, o = 0; o < rgba.length; i += p.channels, o += 4) {
    rgba[o] = p.data[i] >> 8
    rgba[o + 1] = p.data[i + 1] >> 8
    rgba[o + 2] = p.data[i + 2] >> 8
    rgba[o + 3] = p.channels === 4 ? p.data[i + 3] >> 8 : 255
  }
  return createImageBitmap(new ImageData(rgba, img.width, img.height))
}

async function thumbnail(file: File, size: number): Promise<ImageBitmap> {
  const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer())
  const kind = sniff(head, file.name)
  const quiet = (): void => {}
  const opts: WorkerDecodeOptions = { maxEdge: size, half: true, wantPreview: false }
  if (kind.family === 'raw') {
    const buf = await file.arrayBuffer()
    const info = scanContainer(buf)
    const pick = pickJpeg(info.jpegs, size)
    if (pick) {
      try {
        return await embeddedBitmap(buf, pick, info, size)
      } catch {
        // 아래로
      }
    }
    const t = await rawThumbnail(new Uint8Array(buf))
    if (t) {
      try {
        return await thumbBitmap(t, size)
      } catch {
        // 아래로
      }
    }
    return imageToBitmap((await decodeRawFile(file, kind, opts, quiet, quiet)).image)
  }
  if (kind.family === 'heif') return imageToBitmap(await decodeHeifFile(file, kind, opts, quiet))
  if (kind.family === 'tiff') return imageToBitmap(await decodeTiffFile(file, kind, opts, quiet))
  try {
    return await decodeBlob(file, size)
  } catch (err) {
    throw new DecodeError(kind.family === 'unknown' ? 'unsupported' : 'corrupt', err instanceof Error ? err.message : 'cannot decode')
  }
}

// ───────── 엔진에 넘길 준비 ─────────

/** 큰 16비트 그림: 엔진이 화면 스레드에서 할 일(줄인 판 · 길잡이 계산)을 여기서 미리 한다 */
function prepareFor(image: DecodedImage): Prepared | undefined {
  const p = image.pixels
  if (p.type !== 'u16' || !needsProxy(image.width, image.height)) return undefined
  try {
    return prepareSource(p.data, p.channels, p.linear, image.width, image.height, { guides: true, baseExposure: p.linear ? image.baseExposure || 0 : 0, black: p.linear ? p.black : 0 })
  } catch {
    // 없어도 엔진이 스스로 만든다
    return undefined
  }
}

// ───────── 들머리 ─────────

async function decode(id: number, file: File, opts: WorkerDecodeOptions): Promise<{ image: DecodedImage; recycle: boolean }> {
  const progress = (p: DecodeProgress): void => post({ id, type: 'progress', progress: p })
  const preview = (image: DecodedImage): void => post({ id, type: 'preview', image }, transferOf(image))
  progress({ stage: 'read' })
  const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer())
  const kind = sniff(head, file.name)
  switch (kind.family) {
    case 'raw':
      return decodeRawFile(file, kind, opts, progress, preview)
    case 'heif':
      return { image: await decodeHeifFile(file, kind, opts, progress), recycle: false }
    case 'tiff':
      return { image: await decodeTiffFile(file, kind, opts, progress), recycle: false }
    case 'bitmap':
      return { image: await decodeBitmapFile(file, kind, opts, progress), recycle: false }
    default:
      // 모르는 형식 — 브라우저가 풀면 그것으로
      return { image: await decodeBitmapFile(file, kind, opts, progress).catch(() => Promise.reject(new DecodeError('unsupported', `unsupported format: ${kind.format}`))), recycle: false }
  }
}

scope.onmessage = (e: MessageEvent<WorkerRequest>): void => {
  const req = e.data
  const run =
    req.type === 'thumbnail'
      ? thumbnail(req.file, req.size).then((bitmap) => post({ id: req.id, type: 'thumb', bitmap, recycle: rawLoaded() }, [bitmap]))
      : decode(req.id, req.file, req.opts).then(({ image, recycle }) => {
          const prepared = prepareFor(image)
          post({ id: req.id, type: 'progress', progress: { stage: 'done', ratio: 1 } })
          post({ id: req.id, type: 'done', image, recycle, prepared }, prepared ? [...transferOf(image), ...preparedBuffers(prepared)] : transferOf(image))
        })
  run.catch((err: unknown) => post({ id: req.id, type: 'error', ...toError(err) }))
}
