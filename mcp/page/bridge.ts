// 현상실 엔진 다리 — 서버(server.mjs)가 headless Chromium 에서 이 쪽을 열고 window.__hs 를 부른다.
// 편집 · 내보내기 계산은 전부 앱(src)의 것을 그대로 쓴다.
import { analyze, autoAdjust, estimateUpright, rawDetail, suggestConcept, uprightAmount } from '../../src/auto'
import { defaultParams } from '../../src/core/defaults'
import { aspectValue, maxCrop, orientedSize, outputSize } from '../../src/core/geometry'
import type { DecodedImage, EditParams, Geometry, ImageStats, TonePatch } from '../../src/core/types'
import { decoder } from '../../src/decode'
import { createRenderer } from '../../src/engine'
import { attachExif, encodeCanvas, supportedFormats } from '../../src/export/encode'
import { exifFor, hasGps } from '../../src/export/exif'
import { exportName, numbered } from '../../src/export/name'
import { renderOne } from '../../src/export/render'
import { FORMATS, type ExportFormat } from '../../src/export/settings'
import { applyPatch, getLook, resolveParams } from '../../src/looks'
import { GRAIN_PATHS, PREVIEW_EDGE, PREVIEW_QUALITY, SUFFIX, buildCatalog, toSettings, type ExportInput } from './catalog'

/** 분석용 작은 그림 긴 변 @sync state/store ANALYSIS_EDGE */
const ANALYSIS_EDGE = 256
/** 선 찾기용 그림 긴 변 @sync ui/overlays/guideSession UPRIGHT_EDGE */
const UPRIGHT_EDGE = 640
const FULL_CROP = { x: 0, y: 0, w: 1, h: 1 }

export interface EditInput {
  auto?: { concept: string; strength?: number }
  look?: { id: string; amount?: number }
  adjust?: TonePatch
  grain?: { amount?: number; size?: number; rough?: number; color?: boolean }
  geometry?: {
    rotate90?: 0 | 1 | 2 | 3
    flip_h?: boolean
    flip_v?: boolean
    straighten?: number
    vertical?: number
    horizontal?: number
    upright?: 'level' | 'auto'
    crop_aspect?: string
  }
  export?: ExportInput
}

interface Opened {
  img: DecodedImage
  linear: boolean
  stats: ImageStats | null
  gps: boolean
}

const canvas = document.getElementById('c') as HTMLCanvasElement
const input = document.getElementById('f') as HTMLInputElement
const renderer = createRenderer(canvas)
let cur: Opened | null = null
let held: Blob | null = null

const round = (v: number, d = 2): number => Math.round(v * 10 ** d) / 10 ** d

class InputError extends Error {}

/** exifr 로 위치 정보가 있는지만 본다(RAW · TIFF 는 원본 APP1 을 들고 있지 않다). 좌표는 읽어도 돌려주지 않는다 */
async function fileHasGps(file: File): Promise<boolean> {
  try {
    const exifr = await import('exifr')
    const t = (await exifr.parse(file, { tiff: true, exif: false, gps: true, ifd1: false, interop: false, makerNote: false, userComment: false, xmp: false, icc: false, iptc: false, jfif: false, pick: ['GPSLatitude', 'GPSLongitude'], reviveValues: false, translateValues: false, mergeOutput: true })) as Record<string, unknown> | undefined
    return !!t && (t.GPSLatitude != null || t.GPSLongitude != null || t.latitude != null)
  } catch {
    return false
  }
}

function drop(): void {
  const old = cur
  cur = null
  held = null
  if (old && old.img.pixels.type === 'bitmap') old.img.pixels.bitmap.close()
}

function need(): Opened {
  if (!cur) throw new Error('no photo is open')
  return cur
}

/** 그 사진의 처음 값 @sync state/store baseParams */
function baseParams(o: Opened): EditParams {
  const p = defaultParams()
  if (o.img.kind === 'raw' && o.linear) p.detail = rawDetail(o.img.meta)
  return p
}

function shutterText(s: number | undefined): string | undefined {
  if (!s) return undefined
  return s >= 0.4 ? `${round(s, 1)}s` : `1/${Math.round(1 / s)}`
}

function describe(o: Opened) {
  const m = o.img.meta
  return {
    file: m.fileName,
    format: m.format,
    kind: o.img.kind,
    width: o.img.width,
    height: o.img.height,
    megapixels: round((o.img.width * o.img.height) / 1e6, 1),
    file_bytes: m.fileSize,
    bit_depth: m.bitDepth,
    raw_linear: o.linear,
    ...(o.img.previewOnly ? { preview_only: true } : {}),
    ...(m.width && (m.width !== o.img.width || m.height !== o.img.height) ? { original_width: m.width, original_height: m.height } : {}),
    shot: {
      make: m.make,
      model: m.model,
      lens: m.lens,
      iso: m.iso,
      shutter_seconds: m.shutter,
      shutter: shutterText(m.shutter),
      aperture: m.aperture,
      focal_length_mm: m.focalLength,
      taken_at: m.takenAt,
    },
    has_gps: o.gps,
  }
}

/** 256칸 밝기 분포에서 q 자리(0..100 %) */
function percentile(bins: Uint32Array, total: number, q: number): number {
  let acc = 0
  for (let i = 0; i < bins.length; i++) {
    acc += bins[i]
    if (acc >= total * q) return round((i / (bins.length - 1)) * 100, 1)
  }
  return 100
}

/** 편집값에서 처음 값과 달라진 것만 */
function changed(p: EditParams, base: EditParams): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const sec of ['wb', 'light', 'presence', 'detail', 'effects'] as const) {
    const a = p[sec] as Record<string, number | boolean>
    const b = base[sec] as Record<string, number | boolean>
    const diff = Object.entries(a).filter(([k, v]) => v !== b[k])
    if (diff.length) out[sec] = Object.fromEntries(diff.map(([k, v]) => [k, typeof v === 'number' ? round(v) : v]))
  }
  const same = (x: unknown, y: unknown): boolean => JSON.stringify(x) === JSON.stringify(y)
  const more = (['curve', 'hsl', 'grading', 'mono'] as const).filter((sec) => !same(p[sec], base[sec]))
  if (more.length) out.also_changed = more
  return out
}

function geometryOf(o: Opened, p: EditParams, g: NonNullable<EditInput['geometry']>): { geometry: Geometry; upright?: Record<string, unknown> } {
  const geo: Geometry = { ...p.geometry, crop: { ...FULL_CROP }, aspect: null }
  if (g.rotate90 !== undefined) geo.rotate90 = g.rotate90
  if (g.flip_h !== undefined) geo.flipH = g.flip_h
  if (g.flip_v !== undefined) geo.flipV = g.flip_v
  let upright: Record<string, unknown> | undefined
  if (g.upright) {
    // 방향만 잡은 그림에서 선을 찾는다 @sync ui/overlays/guideSession autoUpright
    const flat: EditParams = { ...p, geometry: geo, effects: { ...p.effects, grain: 0 } }
    const thumb = renderer.renderThumb(resolveParams(flat, { linearSource: o.linear }), UPRIGHT_EDGE)
    const solve = estimateUpright({ width: thumb.width, height: thumb.height, data: thumb.data, channels: 4 })
    const amount = uprightAmount(solve, g.upright)
    geo.straighten = amount.straighten
    geo.vertical = amount.vertical
    geo.horizontal = amount.horizontal
    upright = { mode: g.upright, found: solve.ok, ...(solve.reason ? { reason: solve.reason } : {}), lines: solve.lines }
  }
  // 손으로 준 값이 자동보다 먼저다
  if (g.straighten !== undefined) geo.straighten = g.straighten
  if (g.vertical !== undefined) geo.vertical = g.vertical
  if (g.horizontal !== undefined) geo.horizontal = g.horizontal
  const size = orientedSize(geo, o.img.width, o.img.height)
  const tilted = geo.straighten !== 0 || geo.vertical !== 0 || geo.horizontal !== 0
  const aspect = g.crop_aspect ?? null
  const ratio = aspectValue(aspect, size.width, size.height)
  if (aspect && ratio === null) throw new InputError(`crop_aspect "${aspect}" is not "original" or "W:H"`)
  geo.aspect = aspect
  // 빈 곳이 나오지 않게 그림 안에 들어가는 가장 큰 틀
  if (tilted || (ratio !== null && Math.abs(ratio - size.width / size.height) > 1e-6)) geo.crop = maxCrop(size.width, size.height, geo, ratio)
  return { geometry: geo, upright }
}

function build(o: Opened, job: EditInput): { params: EditParams; applied: Record<string, unknown> } {
  const base = baseParams(o)
  let p = base
  const applied: Record<string, unknown> = {}
  if (job.auto) {
    if (!buildCatalog().concepts.some((c) => c.id === job.auto?.concept)) throw new InputError(`unknown auto concept "${job.auto.concept}" — call list_options`)
    if (!o.stats) throw new Error('photo analysis failed, auto adjust is unavailable')
    const strength = job.auto.strength ?? buildCatalog().autoStrength.def
    p = applyPatch(p, autoAdjust(o.stats, job.auto.concept, { strength, meta: o.img.meta, linearSource: o.linear }))
    applied.auto = { concept: job.auto.concept, strength }
  }
  if (job.adjust) p = applyPatch(p, job.adjust)
  if (job.grain) {
    const fx: Record<string, number | boolean> = {}
    for (const [key, path] of Object.entries(GRAIN_PATHS)) {
      const v = job.grain[key as keyof typeof GRAIN_PATHS]
      if (v !== undefined) fx[path.split('.')[1]] = v
    }
    if (job.grain.color !== undefined) fx.grainColor = job.grain.color
    p = applyPatch(p, { effects: fx })
  }
  if (job.look) {
    const look = getLook(job.look.id)
    if (!look) throw new InputError(`unknown look "${job.look.id}" — call list_options`)
    const amount = job.look.amount ?? buildCatalog().lookAmount.def
    p = { ...p, look: { id: look.id, strength: amount } }
    applied.look = { id: look.id, name: look.name, amount }
  }
  if (job.geometry) {
    const r = geometryOf(o, p, job.geometry)
    p = { ...p, geometry: r.geometry }
    const g = r.geometry
    applied.geometry = { rotate90: g.rotate90, flip_h: g.flipH, flip_v: g.flipV, straighten: round(g.straighten), vertical: round(g.vertical), horizontal: round(g.horizontal), crop_aspect: g.aspect, crop: { x: round(g.crop.x, 4), y: round(g.crop.y, 4), w: round(g.crop.w, 4), h: round(g.crop.h, 4) } }
    if (r.upright) applied.upright = r.upright
  }
  Object.assign(applied, changed(p, defaultParams()))
  return { params: p, applied }
}

async function toBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer())
  let s = ''
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000))
  return btoa(s)
}

/** 그리는 장치 이름(그래픽 카드인지 소프트웨어인지 보려고) */
function glRenderer(): string | null {
  const gl = document.createElement('canvas').getContext('webgl2')
  if (!gl) return null
  const ext = gl.getExtension('WEBGL_debug_renderer_info')
  const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
  gl.getExtension('WEBGL_lose_context')?.loseContext()
  return name
}

const api = {
  /** 목록 + 이 브라우저가 만들 수 있는 형식 */
  async options() {
    const c = buildCatalog()
    const ok = await supportedFormats()
    return { ...c, formats: c.formats.filter((f) => ok.includes(f.id)), webgl2: renderer.caps.webgl2, maxTextureSize: renderer.caps.maxTextureSize, glRenderer: glRenderer() }
  },

  /** #f 에 넣은 파일을 열어 엔진에 올린다 */
  async open() {
    const file = input.files?.[0]
    if (!file) throw new Error('no file in the input')
    if (!renderer.caps.webgl2) throw new Error('WebGL2 is unavailable in this browser — set HYEONSANGSIL_SOFTWARE_GL=1')
    drop()
    const img = await decoder.decode(file, { maxEdge: renderer.caps.maxTextureSize })
    const linear = img.pixels.type === 'u16' && img.pixels.linear
    renderer.setImage(img)
    await renderer.whenReady?.()
    let stats: ImageStats | null = null
    try {
      stats = analyze(renderer.readAnalysis(ANALYSIS_EDGE), { meta: img.meta, linearSource: linear, whiteLevel: img.whiteLevel })
    } catch (err) {
      console.warn('[분석] 실패', err)
    }
    cur = { img, linear, stats, gps: hasGps(img.exif) || (await fileHasGps(file)) }
    return describe(cur)
  },

  /** 연 사진의 정보 + 처음 값으로 그린 결과의 밝기 분포 */
  inspect() {
    const o = need()
    renderer.setParams(resolveParams(baseParams(o), { linearSource: o.linear }))
    const h = renderer.readHistogram()
    const total = Math.max(1, h.total)
    return {
      ...describe(o),
      luminance: { unit: 'percent of display white (sRGB)', p05: percentile(h.l, total, 0.05), p50: percentile(h.l, total, 0.5), p95: percentile(h.l, total, 0.95), clipped_dark: round(h.clipLow, 4), clipped_bright: round(h.clipHigh, 4) },
      ...(o.stats ? { suggested_concept: suggestConcept(o.stats) } : {}),
    }
  },

  /** 편집값을 만들어 그리고 파일로 만든다. 바이트는 chunk() 로 가져간다. preview = 긴 변 PREVIEW_EDGE 이하 JPEG */
  async render(job: EditInput, mode: 'export' | 'preview') {
    const o = need()
    held = null
    const { params, applied } = build(o, job)
    const preview = mode === 'preview'
    const settings = preview ? toSettings({ format: 'jpeg', quality: PREVIEW_QUALITY, size: { mode: 'long_edge', value: PREVIEW_EDGE }, keep_exif: false }) : toSettings(job.export)
    if (!(await supportedFormats()).includes(settings.format)) throw new InputError(`this browser cannot encode ${FORMATS[settings.format].label} — use one of: ${(await supportedFormats()).join(', ')}`)
    const source = { width: o.img.width, height: o.img.height, linearSource: o.linear }
    const res = await renderOne(renderer, params, source, settings, preview ? { quick: true } : {})
    let blob = await encodeCanvas(res.canvas, settings.format, settings.quality)
    let exif = false
    let gps = false
    // @sync export/run exportShown
    if (!preview && settings.format === 'jpeg' && settings.keepExif) {
      const body = exifFor({ exif: o.img.exif, meta: o.img.meta }, { width: res.plan.width, height: res.plan.height }, { stripGps: settings.stripGps })
      if (body) {
        blob = await attachExif(blob, body)
        exif = true
        gps = !settings.stripGps && hasGps(body)
      }
    }
    held = blob
    const out = outputSize(params.geometry, o.img.width, o.img.height)
    return {
      width: res.canvas.width,
      height: res.canvas.height,
      bytes: blob.size,
      format: settings.format,
      mime: FORMATS[settings.format].mime,
      quality: FORMATS[settings.format].lossy ? settings.quality : null,
      edited_width: out.width,
      edited_height: out.height,
      size_note: res.plan.note,
      exif,
      gps,
      applied,
    }
  },

  /** 만든 파일의 한 조각(base64) */
  async chunk(offset: number, length: number): Promise<string> {
    if (!held) throw new Error('no rendered file')
    return toBase64(held.slice(offset, offset + length))
  },

  release(): void {
    held = null
  },

  close(): void {
    drop()
  },

  /** 저장할 이름: <이름>_edit.<확장자>, n 번째는 번호 */
  name(original: string, format: ExportFormat, n: number): string {
    return numbered(exportName(original, SUFFIX, FORMATS[format].ext), n)
  },

  /** 준 이름의 n 번째 */
  numbered(name: string, n: number): string {
    return numbered(name, n)
  },
}

export type Bridge = typeof api

declare global {
  interface Window {
    __hs?: Bridge
  }
}

window.__hs = api
