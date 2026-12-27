// 엔진 시험 페이지 — Playwright 가 window.E 의 함수를 불러 수치와 그림을 받아 간다
import { baseCurve, linearToSrgb, luma, srgbToLinear } from '../../src/core/color'
import { defaultParams } from '../../src/core/defaults'
import { outputSize } from '../../src/core/geometry'
import type { DecodedImage, Decoder, DeepPartial, EditParams, ImageMeta, LocalMask, Lut3D, ResolvedParams, ViewFlags } from '../../src/core/types'
import { createRenderer } from '../../src/engine'
import { attachPrepared, prepareSource } from '../../src/engine/prepare'
import type { GlRenderer } from '../../src/engine/renderer'
import { makeSuite } from './suite'

type Patch = DeepPartial<EditParams> & { masks?: LocalMask[] }

const canvas = document.getElementById('c') as HTMLCanvasElement
let R: GlRenderer
let linearSource = false
let original: ImageData | null = null

const meta = (w: number, h: number, bitDepth: 8 | 16 = 8): ImageMeta => ({ fileName: 'test', fileSize: 0, format: 'TEST', width: w, height: h, bitDepth })

function merge<T>(base: T, patch: unknown): T {
  if (patch === undefined) return base
  if (Array.isArray(patch) || patch === null || typeof patch !== 'object') return patch as T
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) }
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) out[k] = merge(out[k], v)
  return out as T
}

/** 필터 없는 간단한 풀이(looks 모듈 없이 엔진만 시험) */
function resolve(patch: Patch = {}, linear = linearSource): ResolvedParams {
  const p = merge(defaultParams(), patch)
  const { look: _look, curve, profile, ...rest } = p
  void _look
  return {
    ...rest,
    base: profile.base === 'auto' ? (linear ? 'standard' : 'none') : profile.base,
    curves: [curve],
    monoAmount: p.mono.on ? 1 : 0,
    lutStrength: p.lut.id ? p.lut.strength / 100 : 0,
  }
}

function boot(opts: { forceNoFloat?: boolean; tile?: number; syncUpload?: boolean } = {}): { caps: GlRenderer['caps']; renderer: string } {
  if (R) R.dispose()
  // 컨텍스트 설정이 달라질 수 있어 캔버스를 새로 만든다
  const fresh = canvas.cloneNode(false) as HTMLCanvasElement
  const old = document.getElementById('c') as HTMLCanvasElement
  old.replaceWith(fresh)
  R = createRenderer(fresh, opts) as GlRenderer
  const gl = fresh.getContext('webgl2') as WebGL2RenderingContext
  const dbg = gl.getExtension('WEBGL_debug_renderer_info')
  return { caps: R.caps, renderer: String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) }
}

function imageDataOf(src: CanvasImageSource, w: number, h: number): ImageData {
  const c = new OffscreenCanvas(w, h)
  const ctx = c.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D
  ctx.drawImage(src, 0, 0)
  return ctx.getImageData(0, 0, w, h)
}

async function bitmapOf(url: string): Promise<ImageBitmap> {
  const blob = await (await fetch(url)).blob()
  return createImageBitmap(blob, { imageOrientation: 'from-image', colorSpaceConversion: 'default' })
}

type SourceKind = 'bitmap' | 'u8' | 'u16'

/** 그림 파일을 올린다. kind 로 화소 자료 종류를 바꿔 본다 */
async function load(url: string, kind: SourceKind = 'bitmap'): Promise<{ width: number; height: number; ms: number }> {
  const bitmap = await bitmapOf(url)
  const w = bitmap.width
  const h = bitmap.height
  original = imageDataOf(bitmap, w, h)
  linearSource = false
  let img: DecodedImage
  if (kind === 'bitmap') img = { kind: 'bitmap', width: w, height: h, pixels: { type: 'bitmap', bitmap }, baseExposure: 0, whiteLevel: 1, meta: meta(w, h) }
  else if (kind === 'u8') img = { kind: 'bitmap', width: w, height: h, pixels: { type: 'u8', data: original.data }, baseExposure: 0, whiteLevel: 1, meta: meta(w, h) }
  else {
    // 감마 16비트(8비트 값을 257 배)
    const d = new Uint16Array(w * h * 3)
    for (let i = 0, j = 0; i < original.data.length; i += 4, j += 3) {
      d[j] = original.data[i] * 257
      d[j + 1] = original.data[i + 1] * 257
      d[j + 2] = original.data[i + 2] * 257
    }
    img = { kind: 'bitmap', width: w, height: h, pixels: { type: 'u16', data: d, channels: 3, linear: false }, baseExposure: 0, whiteLevel: 1, meta: meta(w, h, 16) }
  }
  const t0 = performance.now()
  R.setImage(img)
  R.setParams(resolve())
  return { width: w, height: h, ms: performance.now() - t0 }
}

/** 큰 그림: scene 을 늘려 w×h 비트맵으로 */
async function loadBig(url: string, w: number, h: number): Promise<{ width: number; height: number; ms: number; timings: GlRenderer['timings'] }> {
  const blob = await (await fetch(url)).blob()
  const bitmap = await createImageBitmap(blob, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' })
  original = null
  linearSource = false
  const t0 = performance.now()
  R.setImage({ kind: 'bitmap', width: w, height: h, pixels: { type: 'bitmap', bitmap }, baseExposure: 0, whiteLevel: 1, meta: meta(w, h) })
  R.setParams(resolve())
  return { width: w, height: h, ms: performance.now() - t0, timings: { ...R.timings } }
}

/**
 * 진짜 파일(NEF 등)을 decode 모듈로 풀어 올린다 — 엔진 시험은 decode 에 기대지 않으므로 여기서만 느슨하게 불러 쓴다.
 * 파일은 <input id="file"> 에 Playwright 가 넣어 준다
 */
async function loadFile(): Promise<Record<string, unknown>> {
  const input = document.getElementById('file') as HTMLInputElement
  const file = input.files?.[0]
  if (!file) throw new Error('파일이 없다')
  const path = '/src/decode/index.ts'
  const mod = (await import(/* @vite-ignore */ path)) as { decoder: Decoder }
  const t0 = performance.now()
  const img = await mod.decoder.decode(file)
  const tDecode = performance.now() - t0
  original = null
  linearSource = img.pixels.type === 'u16' && img.pixels.linear
  // 올리는 동안 화면 스레드가 가장 오래 멈춘 시간을 잰다(타이머가 제때 못 도는 틈)
  const probe = stallProbe()
  const t1 = performance.now()
  R.setImage(img)
  R.setParams(resolve())
  const setImageMs = Math.round(performance.now() - t1)
  const syncTimings = { ...R.timings }
  // 큰 RAW 는 온 크기가 뒤에서 올라온다 — 그동안도 같이 잰다
  const maybe = R as GlRenderer & { whenReady?: () => Promise<void>; sourceReady?: () => boolean }
  const readyAtOnce = maybe.sourceReady ? maybe.sourceReady() : true
  if (maybe.whenReady) await maybe.whenReady()
  const fullMs = Math.round(performance.now() - t1)
  await new Promise((r) => setTimeout(r, 60))
  const longestStall = Math.round(probe.stop())
  return {
    setImageMs,
    fullMs,
    readyAtOnce,
    longestStall,
    syncTimings,
    kind: img.kind,
    width: img.width,
    height: img.height,
    pixels: img.pixels.type,
    linear: linearSource,
    baseExposure: img.baseExposure,
    whiteLevel: img.whiteLevel,
    previewOnly: !!img.previewOnly,
    decodeMs: Math.round(tDecode),
    timings: { ...R.timings },
    meta: img.meta,
  }
}

/** 화면 스레드 멈춤 재기: 4ms 타이머 사이가 가장 길게 벌어진 시간(ms) */
function stallProbe(): { stop: () => number } {
  let last = performance.now()
  let worst = 0
  const tick = (): void => {
    const now = performance.now()
    if (now - last > worst) worst = now - last
    last = now
  }
  const id = setInterval(tick, 4)
  return {
    stop: () => {
      tick()
      clearInterval(id)
      return worst
    },
  }
}

// ───────── 합성 선형 16비트(RAW 흉내) ─────────

const hashN = (x: number, y: number): number => {
  let h = (x * 374761393 + y * 668265263) | 0
  h = (h ^ (h >>> 13)) * 1274126177
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}

/**
 * 장면 선형값(1.0 을 넘는 하이라이트 포함)을 만든다. 파일에는 scene / 2^baseExposure 를 16비트로 담는다.
 * 왼쪽: 0..white 로 오르는 회색 띠. 가운데 위: 결이 있는 밝은 구름(장면 1.2..3.2). 아래: 어두운 결. 오른쪽: 색 조각.
 */
function makeLinear(w: number, h: number, white: number, baseExposure: number): { img: DecodedImage; scene: Float32Array } {
  const scene = new Float32Array(w * h * 3)
  const scale = 1 / 2 ** baseExposure
  const data = new Uint16Array(w * h * 3)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1)
      const v = y / (h - 1)
      let r: number
      let g: number
      let b: number
      if (v < 0.12) {
        // 회색 계단 16칸: 0.18 × 2^(-4..+4.5)
        const k = Math.min(15, Math.floor(u * 16))
        const s = Math.min(white, 0.18 * 2 ** (-4 + k * (8.5 / 15)))
        r = g = b = s
      } else if (v < 0.55) {
        // 밝은 구름: 큰 덩어리 + 잔결. 장면값 1.2..3.2
        const big = 0.5 + 0.5 * Math.sin(u * 9 + Math.sin(v * 13) * 1.5) * Math.cos(v * 7 + u * 3)
        const fine = hashN(x >> 2, y >> 2) - 0.5
        const s = 1.2 + 2.0 * big + 0.25 * fine
        r = s * 0.98
        g = s
        b = s * 1.03
      } else if (v < 0.85) {
        // 어두운 땅: 0.004..0.05
        const big = 0.5 + 0.5 * Math.sin(u * 17) * Math.sin(v * 23)
        const fine = hashN(x >> 1, y >> 1)
        const s = 0.004 + 0.03 * big + 0.016 * fine
        r = s * 1.1
        g = s
        b = s * 0.7
      } else {
        // 색 조각 8개(중간 밝기)
        const k = Math.min(7, Math.floor(u * 8))
        const cols = [
          [0.5, 0.08, 0.06],
          [0.55, 0.25, 0.05],
          [0.55, 0.5, 0.06],
          [0.1, 0.4, 0.1],
          [0.06, 0.38, 0.4],
          [0.06, 0.12, 0.5],
          [0.25, 0.1, 0.5],
          [0.18, 0.18, 0.18],
        ]
        ;[r, g, b] = cols[k]
      }
      const i = (y * w + x) * 3
      scene[i] = r
      scene[i + 1] = g
      scene[i + 2] = b
      data[i] = Math.min(65535, Math.round(r * scale * 65535))
      data[i + 1] = Math.min(65535, Math.round(g * scale * 65535))
      data[i + 2] = Math.min(65535, Math.round(b * scale * 65535))
    }
  }
  const img: DecodedImage = { kind: 'raw', width: w, height: h, pixels: { type: 'u16', data, channels: 3, linear: true }, baseExposure, whiteLevel: white, meta: meta(w, h, 16) }
  return { img, scene }
}

let linearScene: Float32Array | null = null
/** prepared = 디코드 워커가 하듯 줄인 판 · 길잡이를 미리 만들어 붙여 둔다 */
function loadLinear(w = 1200, h = 800, white = 4, baseExposure = 2, prepared = false): { ms: number; prepareMs: number } {
  const { img, scene } = makeLinear(w, h, white, baseExposure)
  linearScene = scene
  original = null
  linearSource = true
  const tp = performance.now()
  if (prepared && img.pixels.type === 'u16') attachPrepared(img, prepareSource(img.pixels.data, img.pixels.channels, img.pixels.linear, w, h, { guides: true, baseExposure }))
  const t0 = performance.now()
  R.setImage(img)
  R.setParams(resolve())
  return { ms: performance.now() - t0, prepareMs: t0 - tp }
}

// ───────── 재기 ─────────

interface Stats {
  mean: number
  std: number
  r: number
  g: number
  b: number
  sat: number
  min: number
  max: number
  clipHigh: number
  clipLow: number
  n: number
}

/** 감마 값(0..1) 기준 통계. rect = [x0, y0, x1, y1] (0..1) */
function stats(d: ImageData, rect: [number, number, number, number] = [0, 0, 1, 1]): Stats {
  const x0 = Math.floor(rect[0] * d.width)
  const y0 = Math.floor(rect[1] * d.height)
  const x1 = Math.max(x0 + 1, Math.ceil(rect[2] * d.width))
  const y1 = Math.max(y0 + 1, Math.ceil(rect[3] * d.height))
  let s = 0
  let s2 = 0
  let sr = 0
  let sg = 0
  let sb = 0
  let ssat = 0
  let mn = 1
  let mx = 0
  let hi = 0
  let lo = 0
  let n = 0
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * d.width + x) * 4
      if (d.data[i + 3] < 128) continue
      const r = d.data[i] / 255
      const g = d.data[i + 1] / 255
      const b = d.data[i + 2] / 255
      const l = luma(r, g, b)
      const cmx = Math.max(r, g, b)
      const cmn = Math.min(r, g, b)
      s += l
      s2 += l * l
      sr += r
      sg += g
      sb += b
      ssat += cmx - cmn
      if (l < mn) mn = l
      if (l > mx) mx = l
      if (cmx >= 1) hi++
      if (cmx <= 0) lo++
      n++
    }
  const mean = s / n
  return { mean, std: Math.sqrt(Math.max(0, s2 / n - mean * mean)), r: sr / n, g: sg / n, b: sb / n, sat: ssat / n, min: mn, max: mx, clipHigh: hi / n, clipLow: lo / n, n }
}

/** 잔결 세기: 이웃 화소 차이의 평균(작은 결) */
function fineContrast(d: ImageData, rect: [number, number, number, number] = [0, 0, 1, 1], step = 1): number {
  const x0 = Math.floor(rect[0] * d.width)
  const y0 = Math.floor(rect[1] * d.height)
  const x1 = Math.ceil(rect[2] * d.width) - step
  const y1 = Math.ceil(rect[3] * d.height) - step
  let s = 0
  let n = 0
  const l = (x: number, y: number): number => {
    const i = (y * d.width + x) * 4
    return luma(d.data[i], d.data[i + 1], d.data[i + 2]) / 255
  }
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      s += Math.abs(l(x + step, y) - l(x, y)) + Math.abs(l(x, y + step) - l(x, y))
      n += 2
    }
  return s / n
}

/** 색 노이즈 세기: 이웃 화소 사이 색 차이(r−g, b−g)의 변화 */
function chromaNoise(d: ImageData, rect: [number, number, number, number] = [0, 0, 1, 1], step = 2): number {
  const x0 = Math.floor(rect[0] * d.width)
  const y0 = Math.floor(rect[1] * d.height)
  const x1 = Math.ceil(rect[2] * d.width) - step
  const y1 = Math.ceil(rect[3] * d.height) - step
  let s = 0
  let n = 0
  const c = (x: number, y: number): [number, number] => {
    const i = (y * d.width + x) * 4
    return [(d.data[i] - d.data[i + 1]) / 255, (d.data[i + 2] - d.data[i + 1]) / 255]
  }
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const a = c(x, y)
      const b = c(x + step, y)
      const e = c(x, y + step)
      s += Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[0] - e[0]) + Math.abs(a[1] - e[1])
      n += 4
    }
  return s / n
}

/** 8비트 RGBA 자료를 그대로 올린다(합성 그림 시험) */
function loadPixels(w: number, h: number, fill: (x: number, y: number) => [number, number, number]): void {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const c = fill(x, y)
      const i = (y * w + x) * 4
      data[i] = c[0]
      data[i + 1] = c[1]
      data[i + 2] = c[2]
      data[i + 3] = 255
    }
  original = new ImageData(data, w, h)
  linearSource = false
  R.setImage({ kind: 'bitmap', width: w, height: h, pixels: { type: 'u8', data }, baseExposure: 0, whiteLevel: 1, meta: meta(w, h) })
  R.setParams(resolve())
}

function diff(a: ImageData, b: ImageData): { max: number; mean: number; over1: number; same: boolean; n: number } {
  if (a.width !== b.width || a.height !== b.height) return { max: 999, mean: 999, over1: 1, same: false, n: 0 }
  let mx = 0
  let sum = 0
  let over = 0
  const n = a.width * a.height
  for (let i = 0; i < a.data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const e = Math.abs(a.data[i + c] - b.data[i + c])
      if (e > mx) mx = e
      sum += e
      if (e > 1) over++
    }
  }
  return { max: mx, mean: sum / (n * 3), over1: over / (n * 3), same: mx === 0, n }
}

const thumb = (patch: Patch = {}, edge = 256): ImageData => R.renderThumb(resolve(patch), edge)

async function full(patch: Patch = {}, maxEdge?: number): Promise<ImageData> {
  const c = await R.renderFull(resolve(patch), { maxEdge })
  const ctx = c.getContext('2d') as OffscreenCanvasRenderingContext2D
  return ctx.getImageData(0, 0, c.width, c.height)
}

function toUrl(d: ImageData): string {
  const c = document.createElement('canvas')
  c.width = d.width
  c.height = d.height
  ;(c.getContext('2d') as CanvasRenderingContext2D).putImageData(d, 0, 0)
  return c.toDataURL('image/png')
}

/** 이름표 붙은 그림 모음 한 장 */
function sheet(items: { label: string; patch?: Patch; image?: ImageData; crop?: [number, number, number, number] }[], edge = 420, cols = 3): string {
  const cells = items.map((it) => {
    let d = it.image ?? thumb(it.patch ?? {}, it.crop ? 4096 : edge)
    if (it.crop) {
      // 100% 로 잘라 보기
      const x = Math.floor(it.crop[0] * d.width)
      const y = Math.floor(it.crop[1] * d.height)
      const w = Math.min(d.width - x, Math.floor(it.crop[2] * d.width))
      const h = Math.min(d.height - y, Math.floor(it.crop[3] * d.height))
      const c = new OffscreenCanvas(d.width, d.height)
      const ctx = c.getContext('2d') as OffscreenCanvasRenderingContext2D
      ctx.putImageData(d, 0, 0)
      d = ctx.getImageData(x, y, w, h)
    }
    return { label: it.label, d }
  })
  const cw = Math.max(...cells.map((c) => c.d.width))
  const chh = Math.max(...cells.map((c) => c.d.height))
  const pad = 8
  const lab = 22
  const rows = Math.ceil(cells.length / cols)
  const c = document.createElement('canvas')
  c.width = cols * (cw + pad) + pad
  c.height = rows * (chh + lab + pad) + pad
  const ctx = c.getContext('2d') as CanvasRenderingContext2D
  ctx.fillStyle = '#1b1b1d'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.font = '14px sans-serif'
  ctx.fillStyle = '#e8e8ea'
  cells.forEach((cell, i) => {
    const x = pad + (i % cols) * (cw + pad)
    const y = pad + Math.floor(i / cols) * (chh + lab + pad)
    ctx.fillText(cell.label, x, y + 15)
    const t = document.createElement('canvas')
    t.width = cell.d.width
    t.height = cell.d.height
    ;(t.getContext('2d') as CanvasRenderingContext2D).putImageData(cell.d, 0, 0)
    ctx.drawImage(t, x, y + lab)
  })
  return c.toDataURL('image/png')
}

/** 화면 캔버스에 그리고 끝까지 기다린 뒤 걸린 시간(ms) */
function frame(patch: Patch | null, view: { width: number; height: number; scale: number; cx?: number; cy?: number }, flags: Partial<ViewFlags> = {}): number {
  if (patch) R.setParams(resolve(patch))
  R.setFlags({ before: false, clipWarn: false, maskOverlay: null, split: null, ...flags })
  R.setView({ width: view.width, height: view.height, scale: view.scale, cx: view.cx ?? 0.5, cy: view.cy ?? 0.5 })
  const t0 = performance.now()
  R.renderNow()
  R.finish()
  return performance.now() - t0
}

/** 화면 캔버스를 그린 직후 읽는다 */
function grab(): ImageData {
  const c = R.canvas
  const o = new OffscreenCanvas(c.width, c.height)
  const ctx = o.getContext('2d') as OffscreenCanvasRenderingContext2D
  ctx.drawImage(c, 0, 0)
  return ctx.getImageData(0, 0, c.width, c.height)
}

function fitScale(view: { width: number; height: number }, patch: Patch = {}): number {
  const s = R.sourceSize()
  const o = outputSize(resolve(patch).geometry, s.width, s.height)
  return Math.min(view.width / o.width, view.height / o.height)
}

function identityLut(n: number, f: (r: number, g: number, b: number) => [number, number, number] = (r, g, b) => [r, g, b]): Lut3D {
  const data = new Float32Array(n * n * n * 3)
  let i = 0
  for (let b = 0; b < n; b++)
    for (let g = 0; g < n; g++)
      for (let r = 0; r < n; r++) {
        const o = f(r / (n - 1), g / (n - 1), b / (n - 1))
        data[i++] = o[0]
        data[i++] = o[1]
        data[i++] = o[2]
      }
  return { id: 'test', name: 'test', size: n, data }
}

const E = {
  boot,
  stallProbe,
  /** 온 크기 원본이 다 올라올 때까지 */
  whenReady: (): Promise<void> => (R as GlRenderer & { whenReady?: () => Promise<void> }).whenReady?.() ?? Promise.resolve(),
  load,
  loadBig,
  loadLinear,
  loadFile,
  resolve,
  thumb,
  full,
  stats,
  fineContrast,
  chromaNoise,
  loadPixels,
  diff,
  toUrl,
  sheet,
  frame,
  grab,
  fitScale,
  identityLut,
  baseCurve,
  linearToSrgb,
  srgbToLinear,
  get R() {
    return R
  },
  get original() {
    return original
  },
  get linearScene() {
    return linearScene
  },
}

export type EngineApi = typeof E
const S = makeSuite(E)

declare global {
  interface Window {
    E: typeof E
    S: typeof S
  }
}
window.E = E
window.S = S
document.title = 'engine 시험 준비됨'
