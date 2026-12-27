// 디코더 시험 페이지 — Playwright 가 window.decodeTest 를 부른다(run.cjs)
import { baseCurve, linearToSrgb, luma } from '../../src/core/color'
import type { DecodedImage, DecodeOptions, DecodeProgress } from '../../src/core/types'
import { decoder } from '../../src/decode'

interface Summary {
  ok: boolean
  error?: { name: string; code?: string; message: string }
  ms: number
  kind?: string
  width?: number
  height?: number
  pixelType?: string
  channels?: number
  linear?: boolean
  length?: number
  baseExposure?: number
  whiteLevel?: number
  previewOnly?: boolean
  meta?: unknown
  exifBytes?: number
  max?: number[]
  mean?: number[]
  /** 요청한 자리의 화소(0..1) */
  points?: number[][]
  progress: string[]
  preview?: { ms: number; width: number; height: number; pixelType: string; metaWidth: number; metaHeight: number; mean: number[] }
  /** 화면 스레드가 가장 오래 멈춘 시간(ms) */
  longestStall: number
}

// 워커를 몇 번 띄웠는지 센다(큰 RAW 뒤 · 취소 뒤 새로 띄우는지 확인)
let workersSpawned = 0
const NativeWorker = window.Worker
window.Worker = class extends NativeWorker {
  constructor(url: string | URL, options?: WorkerOptions) {
    super(url, options)
    workersSpawned++
  }
}

const out = document.getElementById('out') as HTMLDivElement
const kept = new Map<string, DecodedImage>()

async function fileFrom(url: string): Promise<File> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`fetch ${url}: ${res.status}`)
  const name = url.split('/').pop() ?? 'file'
  return new File([await res.blob()], name)
}

/** 그림을 8비트 RGBA 로(선형이면 기본 밝기 · 기본 톤을 입혀 엔진이 그릴 모습에 가깝게) */
function toRgba(img: DecodedImage): ImageData {
  const p = img.pixels
  const w = img.width
  const h = img.height
  if (p.type === 'bitmap') {
    const c = new OffscreenCanvas(w, h)
    const ctx = c.getContext('2d')!
    ctx.drawImage(p.bitmap, 0, 0)
    return ctx.getImageData(0, 0, w, h)
  }
  const rgba = new Uint8ClampedArray(w * h * 4)
  if (p.type === 'u8') {
    rgba.set(p.data)
    return new ImageData(rgba, w, h)
  }
  const gain = Math.pow(2, img.baseExposure)
  const lut = new Uint8Array(65536)
  // 선형 버퍼의 0점(black) 아래는 0
  const b = blackOf(p)
  for (let i = 0; i < 65536; i++) lut[i] = p.linear ? Math.round(linearToSrgb(baseCurve((Math.max(0, i - b) / (65535 - b)) * gain, img.whiteLevel)) * 255) : i >> 8
  for (let i = 0, o = 0; o < rgba.length; i += p.channels, o += 4) {
    rgba[o] = lut[p.data[i]]
    rgba[o + 1] = lut[p.data[i + 1]]
    rgba[o + 2] = lut[p.data[i + 2]]
    rgba[o + 3] = 255
  }
  return new ImageData(rgba, w, h)
}

function show(label: string, img: DecodedImage): void {
  const fig = document.createElement('figure')
  const cap = document.createElement('figcaption')
  cap.textContent = `${label} — ${img.width}×${img.height} ${img.pixels.type}${img.previewOnly ? ' (previewOnly)' : ''}`
  const c = document.createElement('canvas')
  c.width = img.width
  c.height = img.height
  c.getContext('2d')!.putImageData(toRgba(img), 0, 0)
  fig.append(cap, c)
  out.append(fig)
}

/** 선형 16비트 버퍼의 0점(없으면 0) */
const blackOf = (p: DecodedImage['pixels']): number => (p.type === 'u16' && p.linear && p.black ? p.black : 0)

/** 화소값(0..1): u16 은 0점을 뺀 값(음수일 수 있다), 그 밖은 8비트 */
function pixelAt(img: DecodedImage, rgba: ImageData | null, x: number, y: number): number[] {
  const p = img.pixels
  if (p.type === 'u16') {
    const i = (y * img.width + x) * p.channels
    const b = blackOf(p)
    return [(p.data[i] - b) / (65535 - b), (p.data[i + 1] - b) / (65535 - b), (p.data[i + 2] - b) / (65535 - b)]
  }
  const d = rgba!.data
  const i = (y * img.width + x) * 4
  return [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255]
}

function stats(img: DecodedImage, rgba: ImageData | null): { max: number[]; mean: number[] } {
  const max = [0, 0, 0]
  const sum = [0, 0, 0]
  const p = img.pixels
  const n = img.width * img.height
  if (p.type === 'u16') {
    for (let i = 0; i < p.data.length; i += p.channels)
      for (let c = 0; c < 3; c++) {
        const v = p.data[i + c]
        if (v > max[c]) max[c] = v
        sum[c] += v
      }
    const b = blackOf(p)
    return { max: max.map((v) => (v - b) / (65535 - b)), mean: sum.map((v) => (v / n - b) / (65535 - b)) }
  }
  const d = rgba!.data
  for (let i = 0; i < d.length; i += 4)
    for (let c = 0; c < 3; c++) {
      const v = d[i + c]
      if (v > max[c]) max[c] = v
      sum[c] += v
    }
  return { max: max.map((v) => v / 255), mean: sum.map((v) => v / n / 255) }
}

interface RunOptions {
  maxEdge?: number
  half?: boolean
  preview?: boolean
  /** 읽어 볼 자리 [x, y](0..1 비율) */
  points?: [number, number][]
  show?: boolean
  keep?: string
  /** 이 시간(ms) 뒤 취소 */
  abortAfter?: number
}

async function run(url: string, o: RunOptions = {}): Promise<Summary> {
  const progress: string[] = []
  let stall = 0
  let last = performance.now()
  let ticking = true
  const tick = (): void => {
    const now = performance.now()
    stall = Math.max(stall, now - last)
    last = now
    if (ticking) setTimeout(tick, 4)
  }
  tick()
  const t0 = performance.now()
  let preview: Summary['preview']
  const ac = new AbortController()
  if (o.abortAfter !== undefined) setTimeout(() => ac.abort(), o.abortAfter)
  try {
    const file = await fileFrom(url)
    const t1 = performance.now()
    last = t1
    stall = 0
    const opts: DecodeOptions = {
      maxEdge: o.maxEdge,
      half: o.half,
      signal: ac.signal,
      onProgress: (p: DecodeProgress) => progress.push(`${p.stage}@${Math.round(performance.now() - t1)}`),
    }
    if (o.preview !== false)
      opts.onPreview = (pv) => {
        const rgba = toRgba(pv)
        preview = { ms: performance.now() - t1, width: pv.width, height: pv.height, pixelType: pv.pixels.type, metaWidth: pv.meta.width, metaHeight: pv.meta.height, mean: stats(pv, rgba).mean }
        if (o.show) show(`${file.name} 미리보기`, pv)
      }
    const img = await decoder.decode(file, opts)
    const ms = performance.now() - t1
    ticking = false
    const longestStall = stall
    const p = img.pixels
    const rgba = p.type === 'u16' ? null : toRgba(img)
    const s = stats(img, rgba)
    if (o.show) show(file.name, img)
    if (o.keep) kept.set(o.keep, img)
    return {
      ok: true,
      ms,
      kind: img.kind,
      width: img.width,
      height: img.height,
      pixelType: p.type,
      channels: p.type === 'u16' ? p.channels : 4,
      linear: p.type === 'u16' ? p.linear : false,
      length: p.type === 'bitmap' ? 0 : p.data.length,
      baseExposure: img.baseExposure,
      whiteLevel: img.whiteLevel,
      previewOnly: img.previewOnly,
      meta: img.meta,
      exifBytes: img.exif?.length,
      max: s.max,
      mean: s.mean,
      points: o.points?.map(([fx, fy]) => pixelAt(img, rgba, Math.min(img.width - 1, Math.round(fx * (img.width - 1))), Math.min(img.height - 1, Math.round(fy * (img.height - 1))))),
      progress,
      preview,
      longestStall,
    }
  } catch (err) {
    ticking = false
    const e = err as { name?: string; code?: string; message?: string }
    return { ok: false, ms: performance.now() - t0, error: { name: String(e?.name), code: e?.code, message: String(e?.message ?? err) }, progress, preview, longestStall: stall }
  }
}

async function thumb(url: string, size: number, showIt = false): Promise<{ ok: boolean; ms: number; width?: number; height?: number; mean?: number[]; error?: string }> {
  const t0 = performance.now()
  try {
    const file = await fileFrom(url)
    const t1 = performance.now()
    const bmp = await decoder.thumbnail(file, size)
    const ms = performance.now() - t1
    const c = new OffscreenCanvas(bmp.width, bmp.height)
    const ctx = c.getContext('2d')!
    ctx.drawImage(bmp, 0, 0)
    const d = ctx.getImageData(0, 0, bmp.width, bmp.height).data
    const sum = [0, 0, 0]
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += d[i + k]
    const n = bmp.width * bmp.height
    if (showIt) {
      const fig = document.createElement('figure')
      const cap = document.createElement('figcaption')
      cap.textContent = `${file.name} 작은 그림 ${bmp.width}×${bmp.height}`
      const cv = document.createElement('canvas')
      cv.width = bmp.width
      cv.height = bmp.height
      cv.getContext('2d')!.drawImage(bmp, 0, 0)
      fig.append(cap, cv)
      out.append(fig)
    }
    return { ok: true, ms, width: bmp.width, height: bmp.height, mean: sum.map((v) => v / n / 255) }
  } catch (err) {
    return { ok: false, ms: performance.now() - t0, error: String((err as Error)?.message ?? err) }
  }
}

/** 두 그림(둘 다 keep 으로 남긴 것)을 같은 크기로 줄여 화면값(8비트) 평균 차이 */
function compare(a: string, b: string, edge = 96): { meanAbs: number; lumaA: number; lumaB: number } | null {
  const ia = kept.get(a)
  const ib = kept.get(b)
  if (!ia || !ib) return null
  const small = (img: DecodedImage): Uint8ClampedArray => {
    const src = toRgba(img)
    const full = new OffscreenCanvas(img.width, img.height)
    full.getContext('2d')!.putImageData(src, 0, 0)
    const c = new OffscreenCanvas(edge, edge)
    const ctx = c.getContext('2d')!
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(full, 0, 0, edge, edge)
    return ctx.getImageData(0, 0, edge, edge).data
  }
  const da = small(ia)
  const db = small(ib)
  let diff = 0
  let la = 0
  let lb = 0
  for (let i = 0; i < da.length; i += 4) {
    diff += Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2])
    la += luma(da[i], da[i + 1], da[i + 2])
    lb += luma(db[i], db[i + 1], db[i + 2])
  }
  const n = da.length / 4
  return { meanAbs: diff / (n * 3), lumaA: la / n, lumaB: lb / n }
}

const api = { workers: () => workersSpawned, mode: import.meta.env.DEV ? 'dev' : 'build', run, thumb, compare, accept: decoder.accept, extensions: decoder.extensions, isSupported: (name: string, type = '') => decoder.isSupported(new File([], name, { type })) }
;(window as unknown as { decodeTest: typeof api }).decodeTest = api
