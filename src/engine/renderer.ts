// WebGL2 렌더러 — 원본 텍스처 + 길잡이 판을 올려 두고, 화면 화소만큼만 주 패스로 그린다.
import { DEFAULT_FLAGS, defaultParams } from '../core/defaults'
import { orientedToSource, outputSize } from '../core/geometry'
import type {
  AnalysisImage,
  DecodedImage,
  ExportRenderOptions,
  Histogram,
  Lut3D,
  Renderer,
  ResolvedParams,
  ViewFlags,
  ViewTransform,
} from '../core/types'
import { VERTEX } from './glsl/common'
import { fragmentSource, V_BLOOM, V_COLOR, V_DETAIL, V_FX, V_TONE } from './glsl/main'
import { BLUR_FS, COPY_FS, DOWN4_FS, PICK_FS } from './glsl/util'
import {
  createProgram,
  ensureTarget,
  freeTarget,
  makeTarget,
  makeTexture,
  probeFloatTargets,
  setSampler,
  setUniforms,
  uploadFloat,
  type Program,
  type Target,
} from './glutil'
import { buildGuides } from './guides'
import { boxDownscale, u16HalfLut, u16RowsToHalf } from './half'
import {
  BLOOM_EDGE,
  CURVE_SIZE,
  GLOW_SIGMA,
  GUIDE_A_DIV,
  GUIDE_A_MAX,
  GUIDE_A_SIGMA,
  GUIDE_EDGE,
  HALATION_SIGMA,
  HISTOGRAM_EDGE,
  HUE_LUT_SIZE,
  PICK_EDGE,
  TILE,
} from './tuning'
import { beforeParams, frameUniforms, paramUniforms, variantFor, type Frame, type ParamUniforms, type SourceInfo, type UValue } from './uniforms'

type GL = WebGL2RenderingContext

/** 한가할 때 미리 만들어 둘 변형: 지역 톤 → 톤+색 → 미리보기용 한 벌 → 번짐용 작은 패스 → 색 */
const WARM_VARIANTS = [V_TONE, V_TONE | V_COLOR, V_TONE | V_COLOR | V_FX, V_COLOR, V_TONE | V_COLOR | V_FX | V_BLOOM]
/** 이보다 작게 그리는 미리보기는 변형 한 벌로(값마다 새로 만들지 않는다) */
const SMALL_FULL_SCALE = 0.5

export interface EngineOptions {
  /** 실수 판이 없는 기기 흉내(시험용) */
  forceNoFloat?: boolean
  /** 내보내기 타일 한 변(기본 2048) */
  tile?: number
}

/** 편집값 한 벌에 딸린 GL 자료(곡선 표 · 색상 표 · 번짐 판) */
interface ParamState {
  params: ResolvedParams | null
  overlay: string | null
  gen: number
  pu: ParamUniforms | null
  curveTex: WebGLTexture | null
  curveKey: string
  hueTex: WebGLTexture | null
  hueKey: string
  bloomA: Target | null
  bloomB: Target | null
  bloomOk: boolean
  bloomEdge: number
}

const newState = (): ParamState => ({
  params: null,
  overlay: null,
  gen: -1,
  pu: null,
  curveTex: null,
  curveKey: '',
  hueTex: null,
  hueKey: '',
  bloomA: null,
  bloomB: null,
  bloomOk: false,
  bloomEdge: 0,
})

interface Source {
  tex: WebGLTexture
  info: SourceInfo
  hasMips: boolean
  guideA: Target
  guideT: WebGLTexture
  guideH: WebGLTexture
}

const abortError = (): Error => {
  const e = new Error('내보내기를 멈췄어요')
  e.name = 'AbortError'
  return e
}

const nextTick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

export class GlRenderer implements Renderer {
  readonly canvas: HTMLCanvasElement
  readonly caps: { maxTextureSize: number; floatTargets: boolean; webgl2: boolean }
  /** 마지막 setImage 가 걸린 시간(ms) — 올리기 · 잔결 판 · 길잡이 판 */
  readonly timings = { upload: 0, guideA: 0, guides: 0, total: 0 }

  private gl: GL
  private opts: EngineOptions
  private floatLinear = false
  private floatFull = false
  private lost = false
  private disposed = false

  private vao: WebGLVertexArrayObject | null = null
  private mains = new Map<number, Program>()
  private copyProg!: Program
  private downProg!: Program
  private blurProg!: Program
  private pickProg!: Program
  private flatSampler: WebGLSampler | null = null
  private dummy2d: WebGLTexture | null = null
  private dummy3d: WebGLTexture | null = null

  private image: DecodedImage | null = null
  private src: Source | null = null
  /** 원본 · LUT 이 바뀔 때마다 오른다(딸린 계산 다시 하기) */
  private gen = 0
  private imageGen = 0

  private lut: Lut3D | null = null
  private lutTex: WebGLTexture | null = null
  private retiredLuts: WebGLTexture[] = []
  private exporting = 0

  private params: ResolvedParams | null = null
  private flags: ViewFlags = { ...DEFAULT_FLAGS }
  private view: ViewTransform | null = null
  private screen = newState()
  private before = newState()
  private scratch = newState()
  private beforeFor: ResolvedParams | null = null
  private beforeValue: ResolvedParams | null = null

  private readTarget: Target | null = null
  private histTarget: Target | null = null
  private tileTarget: Target | null = null
  private smallTarget: Target | null = null
  private pickTarget: Target | null = null

  private raf = 0
  private warmTimer: ReturnType<typeof setTimeout> | 0 = 0
  private renderedCb: (() => void) | null = null

  constructor(canvas: HTMLCanvasElement, gl: GL, opts: EngineOptions) {
    this.canvas = canvas
    this.gl = gl
    this.opts = opts
    this.caps = { maxTextureSize: 0, floatTargets: false, webgl2: true }
    canvas.addEventListener('webglcontextlost', this.onLost)
    canvas.addEventListener('webglcontextrestored', this.onRestored)
    this.initGl()
  }

  // ───────── 준비 · 유실 복구 ─────────

  private initGl(): void {
    const gl = this.gl
    const caps = this.caps as { maxTextureSize: number; floatTargets: boolean; webgl2: boolean }
    caps.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
    caps.floatTargets = !this.opts.forceNoFloat && probeFloatTargets(gl)
    this.floatFull = caps.floatTargets && !!gl.getExtension('EXT_color_buffer_float')
    this.floatLinear = !!gl.getExtension('OES_texture_float_linear')
    this.vao = gl.createVertexArray()
    this.mains.clear()
    this.copyProg = createProgram(gl, VERTEX, COPY_FS, 'copy')
    this.downProg = createProgram(gl, VERTEX, DOWN4_FS, 'down4')
    this.blurProg = createProgram(gl, VERTEX, BLUR_FS, 'blur')
    this.pickProg = createProgram(gl, VERTEX, PICK_FS, 'pick')
    this.flatSampler = gl.createSampler()
    if (this.flatSampler) {
      gl.samplerParameteri(this.flatSampler, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.samplerParameteri(this.flatSampler, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.samplerParameteri(this.flatSampler, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.samplerParameteri(this.flatSampler, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    }
    this.dummy2d = makeTexture(gl, gl.NEAREST)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
    this.dummy3d = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_3D, this.dummy3d)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
    gl.disable(gl.BLEND)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.DITHER)
    // 자주 쓰는 변형은 미리 만들어 첫 그리기가 멈칫하지 않게
    this.mainProgram(0)
  }

  private onLost = (e: Event): void => {
    e.preventDefault()
    this.lost = true
    if (this.raf) cancelAnimationFrame(this.raf)
    this.raf = 0
  }

  private onRestored = (): void => {
    if (this.disposed) return
    this.lost = false
    // 옛 자료는 이미 사라졌다 — 손잡이만 버린다
    this.src = null
    this.lutTex = null
    this.retiredLuts = []
    this.readTarget = this.histTarget = this.tileTarget = this.smallTarget = this.pickTarget = null
    this.screen = newState()
    this.before = newState()
    this.scratch = newState()
    this.gen++
    this.initGl()
    const img = this.image
    if (img && !(img.pixels.type === 'bitmap' && img.pixels.bitmap.width === 0)) this.uploadImage(img)
    if (this.lut) this.uploadLut(this.lut)
    this.requestRender()
  }

  private mainProgram(variant: number): Program {
    let p = this.mains.get(variant)
    if (!p) {
      p = createProgram(this.gl, VERTEX, fragmentSource(variant), `main#${variant}`)
      this.mains.set(variant, p)
    }
    return p
  }

  /** 한가할 때 자주 쓰는 변형을 하나씩 미리 만든다(슬라이더를 처음 건드릴 때 멈칫하지 않게) */
  private warm(list: number[]): void {
    if (this.warmTimer || list.length === 0) return
    this.warmTimer = setTimeout(() => {
      this.warmTimer = 0
      if (this.lost || this.disposed) return
      const [v, ...rest] = list
      this.mainProgram(v)
      this.warm(rest)
    }, 400)
  }

  private ready(): boolean {
    return !this.lost && !this.disposed && !!this.src
  }

  // ───────── 원본 올리기 ─────────

  setImage(img: DecodedImage): void {
    this.image = img
    this.imageGen++
    this.gen++
    if (this.lost || this.disposed) return
    this.freeSource()
    this.uploadImage(img)
    this.requestRender()
    this.warm(WARM_VARIANTS.filter((v) => !this.mains.has(v)))
  }

  private freeSource(): void {
    const gl = this.gl
    const s = this.src
    if (!s) return
    gl.deleteTexture(s.tex)
    freeTarget(gl, s.guideA)
    gl.deleteTexture(s.guideT)
    gl.deleteTexture(s.guideH)
    this.src = null
  }

  private uploadImage(img: DecodedImage): void {
    const gl = this.gl
    const t0 = performance.now()
    const px = img.pixels
    const linear = px.type === 'u16' && px.linear
    let tw = img.width
    let th = img.height
    const fit = Math.min(1, this.caps.maxTextureSize / Math.max(tw, th))
    tw = Math.max(1, Math.floor(tw * fit))
    th = Math.max(1, Math.floor(th * fit))
    let tex: WebGLTexture | null = null
    let hasMips = false
    // 메모리가 모자라면 반으로 줄여 다시
    for (let tries = 0; tries < 4; tries++) {
      while (gl.getError() !== gl.NO_ERROR) {
        /* 앞선 오류 비우기 */
      }
      const r = this.uploadPixels(img, tw, th)
      const err = gl.getError()
      if (err === gl.NO_ERROR || gl.isContextLost()) {
        tex = r.tex
        hasMips = r.hasMips
        break
      }
      gl.deleteTexture(r.tex)
      if (err !== gl.OUT_OF_MEMORY || Math.max(tw, th) <= 1024) throw new Error(`engine: 원본을 올리지 못했다(GL 0x${err.toString(16)})`)
      tw = Math.max(1, tw >> 1)
      th = Math.max(1, th >> 1)
    }
    if (!tex) throw new Error('engine: 원본을 올릴 메모리가 모자라다')
    const t1 = performance.now()

    const info: SourceInfo = {
      width: img.width,
      height: img.height,
      texW: tw,
      texH: th,
      whiteLevel: linear ? Math.max(1, img.whiteLevel || 1) : 1,
      baseExposure: linear ? img.baseExposure || 0 : 0,
      srcScale: 1,
      guideAScale: 1,
      guideAW: 1,
      guideAH: 1,
      air: [1, 1, 1],
    }
    // 실수 판이 없으면 잔결 판을 8비트에 담는다 — 흰색 수준으로 나눠 넣고 읽을 때 곱한다
    const encMax = this.caps.floatTargets ? 1 : Math.max(1, info.whiteLevel / 2 ** info.baseExposure)
    info.guideAScale = encMax
    const guideA = this.buildGuideA(tex, tw, th, encMax)
    info.guideAW = guideA.width
    info.guideAH = guideA.height
    const t2 = performance.now()

    this.src = { tex, info, hasMips, guideA, guideT: makeTexture(gl, gl.LINEAR), guideH: makeTexture(gl, gl.LINEAR) }
    const small = this.readSource(GUIDE_EDGE)
    const g = buildGuides(small)
    uploadFloat(gl, this.src.guideT, g.width, g.height, g.tone, this.floatLinear)
    uploadFloat(gl, this.src.guideH, g.width, g.height, g.haze, this.floatLinear)
    info.air = g.air
    const t3 = performance.now()
    this.timings.upload = t1 - t0
    this.timings.guideA = t2 - t1
    this.timings.guides = t3 - t2
    this.timings.total = t3 - t0
  }

  private uploadPixels(img: DecodedImage, tw: number, th: number): { tex: WebGLTexture; hasMips: boolean } {
    const gl = this.gl
    const px = img.pixels
    const levels = Math.floor(Math.log2(Math.max(tw, th))) + 1
    const tex = makeTexture(gl, gl.LINEAR_MIPMAP_LINEAR)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
    const resized = tw !== img.width || th !== img.height
    if (px.type === 'bitmap') {
      let source: TexImageSource = px.bitmap
      if (resized) {
        const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(tw, th) : Object.assign(document.createElement('canvas'), { width: tw, height: th })
        const ctx = c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(px.bitmap, 0, 0, tw, th)
        source = c
      }
      gl.texStorage2D(gl.TEXTURE_2D, levels, gl.SRGB8_ALPHA8, tw, th)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source)
      gl.generateMipmap(gl.TEXTURE_2D)
      return { tex, hasMips: true }
    }
    if (px.type === 'u8') {
      const data = resized ? boxDownscale(px.data, img.width, img.height, 4, tw, th) : px.data
      gl.texStorage2D(gl.TEXTURE_2D, levels, gl.SRGB8_ALPHA8, tw, th)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
      gl.generateMipmap(gl.TEXTURE_2D)
      return { tex, hasMips: true }
    }
    // 16비트: 줄 묶음마다 선형 half 로 바꿔 올린다(큰 사본을 만들지 않는다)
    const data = resized ? boxDownscale(px.data, img.width, img.height, px.channels, tw, th) : px.data
    const mips = this.caps.floatTargets
    if (!mips) gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texStorage2D(gl.TEXTURE_2D, mips ? levels : 1, gl.RGBA16F, tw, th)
    const lut = u16HalfLut(px.linear)
    const rows = Math.max(1, Math.min(th, Math.floor((1 << 20) / tw)))
    const buf = new Uint16Array(tw * rows * 4)
    for (let y = 0; y < th; y += rows) {
      const n = Math.min(rows, th - y)
      u16RowsToHalf(data, px.channels, tw, y, n, lut, buf)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, tw, n, gl.RGBA, gl.HALF_FLOAT, buf, 0)
    }
    if (mips) gl.generateMipmap(gl.TEXTURE_2D)
    return { tex, hasMips: mips }
  }

  /** 잔결 판: 원본을 1/4 로 줄여 약하게 흐린 선형 색 */
  private buildGuideA(tex: WebGLTexture, tw: number, th: number, encMax: number): Target {
    const gl = this.gl
    const k = Math.min(1 / GUIDE_A_DIV, GUIDE_A_MAX / Math.max(tw, th))
    const w = Math.max(1, Math.round(tw * k))
    const h = Math.max(1, Math.round(th * k))
    const format = this.caps.floatTargets ? gl.RGBA16F : gl.SRGB8_ALPHA8
    const a = makeTarget(gl, w, h, format)
    const b = makeTarget(gl, w, h, format)
    gl.bindVertexArray(this.vao)
    gl.disable(gl.SCISSOR_TEST)
    gl.viewport(0, 0, w, h)
    gl.bindFramebuffer(gl.FRAMEBUFFER, a.fbo)
    gl.useProgram(this.downProg.prog)
    setSampler(gl, this.downProg, 'uTex', 0, gl.TEXTURE_2D, tex)
    setUniforms(gl, this.downProg, { uSize: [w, h], uTexel: [1 / tw, 1 / th], uScale: 1 / encMax })
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    this.blur(a, b, [GUIDE_A_SIGMA, GUIDE_A_SIGMA])
    freeTarget(gl, b)
    return a
  }

  /** a 를 가로 · 세로로 흐려 다시 a 에(b 는 임시) */
  private blur(a: Target, b: Target, sigma: [number, number]): void {
    const gl = this.gl
    const p = this.blurProg
    const radius = Math.min(24, Math.max(1, Math.ceil(Math.max(sigma[0], sigma[1]) * 2.5)))
    gl.useProgram(p.prog)
    gl.viewport(0, 0, a.width, a.height)
    setUniforms(gl, p, { uSize: [a.width, a.height], uSigma: sigma, uRadius: new Int32Array([radius]) })
    gl.bindFramebuffer(gl.FRAMEBUFFER, b.fbo)
    setSampler(gl, p, 'uTex', 0, gl.TEXTURE_2D, a.tex)
    setUniforms(gl, p, { uStep: [1 / a.width, 0] })
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindFramebuffer(gl.FRAMEBUFFER, a.fbo)
    setSampler(gl, p, 'uTex', 0, gl.TEXTURE_2D, b.tex)
    setUniforms(gl, p, { uStep: [0, 1 / a.height] })
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  /** 원본을 작게 읽는다(선형 RGB, baseExposure 반영) */
  private readSource(maxEdge: number): AnalysisImage {
    const gl = this.gl
    const s = this.src
    if (!s) return { width: 1, height: 1, data: new Float32Array(3) }
    const { info } = s
    const k = Math.min(1, maxEdge / Math.max(info.width, info.height))
    const w = Math.max(1, Math.round(info.width * k))
    const h = Math.max(1, Math.round(info.height * k))
    const base = 2 ** info.baseExposure
    const float = this.caps.floatTargets
    const format = float ? (this.floatFull ? gl.RGBA32F : gl.RGBA16F) : gl.RGBA8
    const t = (this.smallTarget = ensureTarget(gl, this.smallTarget, w, h, format, gl.NEAREST))
    // 밉이 없으면(실수 판 없는 기기의 16비트) 잔결 판에서 읽어 거칠어지지 않게
    const ratio = info.texW / w
    const useGuide = !s.hasMips && ratio > 2
    const encMax = Math.max(1, info.whiteLevel)
    gl.bindVertexArray(this.vao)
    gl.disable(gl.SCISSOR_TEST)
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo)
    gl.viewport(0, 0, w, h)
    gl.useProgram(this.copyProg.prog)
    setSampler(gl, this.copyProg, 'uTex', 0, gl.TEXTURE_2D, useGuide ? s.guideA.tex : s.tex)
    setUniforms(gl, this.copyProg, {
      uSize: [w, h],
      uLod: s.hasMips ? Math.max(0, Math.log2(ratio)) : 0,
      uScale: (useGuide ? info.guideAScale : info.srcScale) * base,
      uEncode: float ? 0 : 1,
      uEncMax: encMax,
    })
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    const data = new Float32Array(w * h * 3)
    if (float) {
      const buf = new Float32Array(w * h * 4)
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, buf)
      for (let i = 0, j = 0; i < buf.length; i += 4, j += 3) {
        data[j] = buf[i]
        data[j + 1] = buf[i + 1]
        data[j + 2] = buf[i + 2]
      }
    } else {
      const buf = new Uint8Array(w * h * 4)
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf)
      for (let i = 0, j = 0; i < buf.length; i += 4, j += 3) {
        for (let c = 0; c < 3; c++) {
          const e = buf[i + c] / 255
          data[j + c] = e * e * encMax
        }
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    return { width: w, height: h, data }
  }

  hasImage(): boolean {
    return !!this.image
  }

  sourceSize(): { width: number; height: number } {
    return this.image ? { width: this.image.width, height: this.image.height } : { width: 0, height: 0 }
  }

  // ───────── 값 받기 ─────────

  setParams(p: ResolvedParams): void {
    this.params = p
  }

  setLut(lut: Lut3D | null): void {
    this.lut = lut
    this.gen++
    if (this.lost || this.disposed) return
    const gl = this.gl
    if (this.lutTex) {
      // 내보내는 중이면 다 끝난 뒤에 지운다
      if (this.exporting > 0) this.retiredLuts.push(this.lutTex)
      else gl.deleteTexture(this.lutTex)
      this.lutTex = null
    }
    if (lut) this.uploadLut(lut)
  }

  private uploadLut(lut: Lut3D): void {
    const gl = this.gl
    const n = lut.size
    if (n < 2 || lut.data.length < n * n * n * 3) return
    const tex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_3D, tex)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB16F, n, n, n, 0, gl.RGB, gl.FLOAT, lut.data, 0)
    this.lutTex = tex
  }

  setFlags(f: Partial<ViewFlags>): void {
    this.flags = { ...this.flags, ...f }
  }

  setView(v: ViewTransform): void {
    this.view = { ...v }
  }

  requestRender(): void {
    if (this.raf || this.lost || this.disposed) return
    this.raf = requestAnimationFrame(() => {
      this.raf = 0
      this.renderNow()
    })
  }

  onRendered(cb: (() => void) | null): void {
    this.renderedCb = cb
  }

  outputSize(): { width: number; height: number } {
    const img = this.image
    if (!img) return { width: 0, height: 0 }
    return outputSize((this.params ?? this.neutral()).geometry, img.width, img.height)
  }

  private neutralValue: ResolvedParams | null = null
  private neutral(): ResolvedParams {
    if (!this.neutralValue) this.neutralValue = beforeParams({ geometry: defaultParams().geometry, base: 'none' })
    return this.neutralValue
  }

  // ───────── 편집값 → GL 자료 ─────────

  private prepare(st: ParamState, p: ResolvedParams, overlay: string | null): ParamUniforms {
    const gl = this.gl
    const s = this.src as Source
    if (st.pu && st.params === p && st.overlay === overlay && st.gen === this.gen) return st.pu
    const pu = paramUniforms(p, s.info, { overlayId: overlay, hasLut: !!this.lutTex, lutSize: this.lut?.size })
    if (pu.curve && pu.curveKey !== st.curveKey) {
      if (!st.curveTex) st.curveTex = makeTexture(gl, gl.LINEAR)
      uploadFloat(gl, st.curveTex, CURVE_SIZE, 1, pu.curve, false)
    }
    st.curveKey = pu.curveKey
    if (pu.hueKey !== st.hueKey || !st.hueTex) {
      if (!st.hueTex) st.hueTex = makeTexture(gl, gl.LINEAR, gl.REPEAT)
      uploadFloat(gl, st.hueTex, HUE_LUT_SIZE, 1, pu.hue, false)
      st.hueKey = pu.hueKey
    }
    st.params = p
    st.overlay = overlay
    st.gen = this.gen
    st.pu = pu
    st.bloomOk = false
    return pu
  }

  private freeState(st: ParamState): void {
    const gl = this.gl
    gl.deleteTexture(st.curveTex)
    gl.deleteTexture(st.hueTex)
    freeTarget(gl, st.bloomA)
    freeTarget(gl, st.bloomB)
  }

  /** 주 패스 한 번 */
  private draw(st: ParamState, p: ResolvedParams, fr: Frame, fbo: WebGLFramebuffer | null, clipWarn = false, full = false): void {
    const gl = this.gl
    const s = this.src as Source
    const pu = st.pu as ParamUniforms
    const variant = variantFor(pu, fr.scale, fr.outMode, full)
    const prog = this.mainProgram(variant)
    gl.bindVertexArray(this.vao)
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.viewport(0, 0, fr.targetW, fr.targetH)
    gl.useProgram(prog.prog)
    setUniforms(gl, prog, pu.u)
    const fu = frameUniforms(p, s.info, fr)
    setUniforms(gl, prog, fu)
    setUniforms(gl, prog, { uClipWarn: clipWarn ? 1 : 0 } as Record<string, UValue>)
    setSampler(gl, prog, 'uSrc', 0, gl.TEXTURE_2D, s.tex)
    // 밉 단계 0 만 읽을 때는 밉을 섞지 않는 샘플러로(읽는 화소 수 절반). 반경 큰 선명은 거친 밉도 읽는다
    const sharp = pu.u.uSharpen as number[]
    const coarseTaps = (variant & V_DETAIL) !== 0 && sharp[0] > 0 && sharp[1] > 1.2
    gl.bindSampler(0, fu.uLod === 0 && !coarseTaps ? this.flatSampler : null)
    setSampler(gl, prog, 'uGuideA', 1, gl.TEXTURE_2D, s.guideA.tex)
    setSampler(gl, prog, 'uGuideT', 2, gl.TEXTURE_2D, s.guideT)
    setSampler(gl, prog, 'uGuideH', 3, gl.TEXTURE_2D, s.guideH)
    setSampler(gl, prog, 'uCurve', 4, gl.TEXTURE_2D, st.curveTex ?? this.dummy2d)
    setSampler(gl, prog, 'uHueLut', 5, gl.TEXTURE_2D, st.hueTex ?? this.dummy2d)
    setSampler(gl, prog, 'uLut3d', 6, gl.TEXTURE_3D, this.lutTex ?? this.dummy3d)
    setSampler(gl, prog, 'uBloom', 7, gl.TEXTURE_2D, st.bloomA?.tex ?? this.dummy2d)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindSampler(0, null)
  }

  /** 번짐 판: 결과 전체를 작게 그려 밝은 곳만 뽑고 두 번 흐린다 */
  private bloom(st: ParamState, p: ResolvedParams, edge: number): void {
    const gl = this.gl
    const pu = st.pu as ParamUniforms
    if (!pu.wantBloom || (st.bloomOk && st.bloomEdge === edge)) return
    const s = this.src as Source
    const out = outputSize(p.geometry, s.info.width, s.info.height)
    const k = edge / Math.max(out.width, out.height)
    const w = Math.max(2, Math.round(out.width * k))
    const h = Math.max(2, Math.round(out.height * k))
    const format = this.caps.floatTargets ? gl.RGBA16F : gl.RGBA8
    st.bloomA = ensureTarget(gl, st.bloomA, w, h, format)
    st.bloomB = ensureTarget(gl, st.bloomB, w, h, format)
    gl.disable(gl.SCISSOR_TEST)
    this.draw(st, p, { targetW: w, targetH: h, originX: 0, originY: 0, outW: w, outH: h, scale: k, flipY: false, premul: false, outMode: 1 }, st.bloomA.fbo, false, true)
    const long = Math.max(w, h)
    this.blur(st.bloomA, st.bloomB, [Math.max(0.6, GLOW_SIGMA * long), Math.max(0.5, HALATION_SIGMA * long)])
    st.bloomOk = true
    st.bloomEdge = edge
  }

  // ───────── 화면 ─────────

  /** 지금 바로 화면에 그린다 */
  renderNow(): void {
    if (this.lost || this.disposed) return
    const gl = this.gl
    const v = this.view
    if (!v) return
    const cw = Math.max(1, Math.round(v.width))
    const ch = Math.max(1, Math.round(v.height))
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw
      this.canvas.height = ch
    }
    const p = this.params
    if (this.src && p) {
      const s = this.src
      const out = outputSize(p.geometry, s.info.width, s.info.height)
      const fr: Frame = {
        targetW: cw,
        targetH: ch,
        // 정수로 맞춰야 100% 에서 화소가 섞이지 않는다
        originX: Math.round(v.cx * out.width * v.scale - cw / 2),
        originY: Math.round(v.cy * out.height * v.scale - ch / 2),
        outW: out.width * v.scale,
        outH: out.height * v.scale,
        scale: v.scale,
        flipY: true,
        premul: true,
        outMode: 0,
      }
      const f = this.flags
      const split = f.before ? null : f.split
      const needAfter = !f.before
      const needBefore = f.before || split !== null
      let bp: ResolvedParams | null = null
      if (needBefore) {
        if (this.beforeFor !== p || !this.beforeValue) {
          this.beforeValue = beforeParams(p)
          this.beforeFor = p
        }
        bp = this.beforeValue
        this.prepare(this.before, bp, null)
      }
      if (needAfter) {
        this.prepare(this.screen, p, f.maskOverlay)
        this.bloom(this.screen, p, BLOOM_EDGE)
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.disable(gl.SCISSOR_TEST)
      gl.viewport(0, 0, cw, ch)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      if (split !== null && bp) {
        const sx = Math.max(0, Math.min(cw, Math.round(split * cw)))
        gl.enable(gl.SCISSOR_TEST)
        gl.scissor(0, 0, sx, ch)
        this.draw(this.before, bp, fr, null, f.clipWarn)
        gl.scissor(sx, 0, cw - sx, ch)
        this.draw(this.screen, p, fr, null, f.clipWarn)
        gl.disable(gl.SCISSOR_TEST)
      } else if (f.before && bp) {
        this.draw(this.before, bp, fr, null, f.clipWarn)
      } else {
        this.draw(this.screen, p, fr, null, f.clipWarn)
      }
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.disable(gl.SCISSOR_TEST)
      gl.viewport(0, 0, cw, ch)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
    }
    this.renderedCb?.()
  }

  /** GPU 가 다 그릴 때까지 기다린다(시간 재기용) */
  finish(): void {
    if (this.lost || this.disposed) return
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
  }

  // ───────── 읽기 ─────────

  readAnalysis(maxEdge = 256): AnalysisImage {
    if (!this.ready()) return { width: 1, height: 1, data: new Float32Array(3) }
    return this.readSource(maxEdge)
  }

  /** 결과 전체를 긴 변 edge 로 그려 8비트로 읽는다 */
  private renderSmall(st: ParamState, p: ResolvedParams, edge: number, target: Target | null): { target: Target; data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number } {
    const gl = this.gl
    const s = this.src as Source
    const out = outputSize(p.geometry, s.info.width, s.info.height)
    const k = Math.min(1, edge / Math.max(out.width, out.height))
    const w = Math.max(1, Math.round(out.width * k))
    const h = Math.max(1, Math.round(out.height * k))
    const t = ensureTarget(gl, target, w, h, gl.RGBA8, gl.NEAREST)
    this.prepare(st, p, null)
    this.bloom(st, p, Math.max(8, Math.min(BLOOM_EDGE, Math.max(w, h))))
    gl.disable(gl.SCISSOR_TEST)
    this.draw(st, p, { targetW: w, targetH: h, originX: 0, originY: 0, outW: w, outH: h, scale: k, flipY: false, premul: false, outMode: 0 }, t.fbo, false, k < SMALL_FULL_SCALE)
    const data = new Uint8ClampedArray(w * h * 4)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    return { target: t, data, width: w, height: h }
  }

  readHistogram(): Histogram {
    const hist: Histogram = { r: new Uint32Array(256), g: new Uint32Array(256), b: new Uint32Array(256), l: new Uint32Array(256), total: 0, clipLow: 0, clipHigh: 0 }
    const p = this.params
    if (!this.ready() || !p) return hist
    // 화면 상태와 같은 편집값이지만 번짐 판 크기가 달라 따로 둔 상태를 쓴다
    const r = this.renderSmall(this.scratch, p, HISTOGRAM_EDGE, this.histTarget)
    this.histTarget = r.target
    const d = r.data
    let low = 0
    let high = 0
    let total = 0
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) continue
      const cr = d[i]
      const cg = d[i + 1]
      const cb = d[i + 2]
      hist.r[cr]++
      hist.g[cg]++
      hist.b[cb]++
      hist.l[Math.round(0.2126 * cr + 0.7152 * cg + 0.0722 * cb)]++
      // 넘침 = 두 채널 이상이 끝에 닿은 화소(화면의 넘침 경고와 같은 기준)
      const md = cr + cg + cb - Math.max(cr, cg, cb) - Math.min(cr, cg, cb)
      if (md >= 255) high++
      else if (md <= 0) low++
      total++
    }
    hist.total = total
    hist.clipLow = total ? low / total : 0
    hist.clipHigh = total ? high / total : 0
    return hist
  }

  renderThumb(p: ResolvedParams, maxEdge: number): ImageData {
    if (!this.ready()) return new ImageData(1, 1)
    const r = this.renderSmall(this.scratch, p, Math.max(1, Math.round(maxEdge)), this.readTarget)
    this.readTarget = r.target
    return new ImageData(r.data, r.width, r.height)
  }

  async renderFull(p: ResolvedParams, opts: ExportRenderOptions = {}): Promise<HTMLCanvasElement | OffscreenCanvas> {
    if (!this.ready()) throw new Error('engine: 그림이 없다')
    const gl = this.gl
    const s = this.src as Source
    const gen = this.imageGen
    const out = outputSize(p.geometry, s.info.width, s.info.height)
    const k = opts.maxEdge && opts.maxEdge > 0 ? Math.min(1, opts.maxEdge / Math.max(out.width, out.height)) : 1
    const W = Math.max(1, Math.round(out.width * k))
    const H = Math.max(1, Math.round(out.height * k))
    const canvas: HTMLCanvasElement | OffscreenCanvas =
      typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H })
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
    if (!ctx) throw new Error('engine: 결과를 담을 캔버스를 만들 수 없다')
    const tile = Math.max(64, Math.min(this.opts.tile ?? TILE, this.caps.maxTextureSize))
    const st = newState()
    const total = Math.ceil(W / tile) * Math.ceil(H / tile)
    let done = 0
    this.exporting++
    try {
      for (let ty = 0; ty < H; ty += tile) {
        for (let tx = 0; tx < W; tx += tile) {
          if (opts.signal?.aborted) throw abortError()
          if (this.lost || this.disposed || !this.src || this.imageGen !== gen) throw new Error('engine: 내보내는 동안 그림이 바뀌었다')
          const tw = Math.min(tile, W - tx)
          const th = Math.min(tile, H - ty)
          // 사이에 화면을 그렸을 수 있으니 타일마다 상태를 다시 묶는다
          this.prepare(st, p, null)
          this.bloom(st, p, BLOOM_EDGE)
          this.tileTarget = ensureTarget(gl, this.tileTarget, tile, tile, gl.RGBA8, gl.NEAREST)
          gl.disable(gl.SCISSOR_TEST)
          this.draw(st, p, { targetW: tw, targetH: th, originX: tx, originY: ty, outW: W, outH: H, scale: k, flipY: false, premul: false, outMode: 0 }, this.tileTarget.fbo)
          const data = new Uint8ClampedArray(tw * th * 4)
          gl.readPixels(0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, data)
          gl.bindFramebuffer(gl.FRAMEBUFFER, null)
          ctx.putImageData(new ImageData(data, tw, th), tx, ty)
          done++
          opts.onProgress?.(done / total)
          if (done < total) await nextTick()
        }
      }
    } finally {
      this.exporting--
      if (!this.lost && !this.disposed) {
        this.freeState(st)
        if (this.exporting === 0) {
          for (const t of this.retiredLuts) gl.deleteTexture(t)
          this.retiredLuts = []
        }
      }
    }
    return canvas
  }

  sampleSource(u: number, v: number): [number, number, number] {
    if (!this.ready()) return [0, 0, 0]
    const gl = this.gl
    const s = this.src as Source
    const geo = (this.params ?? this.neutral()).geometry
    const uv = orientedToSource(geo, { x: Math.min(1, Math.max(0, u)), y: Math.min(1, Math.max(0, v)) })
    const float = this.caps.floatTargets
    const base = 2 ** s.info.baseExposure
    const encMax = Math.max(1, s.info.whiteLevel)
    const t = (this.pickTarget = ensureTarget(gl, this.pickTarget, 1, 1, float ? (this.floatFull ? gl.RGBA32F : gl.RGBA16F) : gl.RGBA8, gl.NEAREST))
    gl.bindVertexArray(this.vao)
    gl.disable(gl.SCISSOR_TEST)
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo)
    gl.viewport(0, 0, 1, 1)
    gl.useProgram(this.pickProg.prog)
    setSampler(gl, this.pickProg, 'uTex', 0, gl.TEXTURE_2D, s.tex)
    // 큰 그림은 거친 밉에서 읽는다 — 5×5 가 긴 변의 일정 몫을 덮게(고감도 RAW 의 노이즈에 흔들리지 않게)
    const level = s.hasMips ? Math.max(0, Math.round(Math.log2(Math.max(s.info.texW, s.info.texH) / PICK_EDGE))) : 0
    setUniforms(gl, this.pickProg, { uUv: [Math.min(uv.x, 0.999999), Math.min(uv.y, 0.999999)], uScale: s.info.srcScale * base, uEncode: float ? 0 : 1, uEncMax: encMax, uLevel: level })
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    let rgb: [number, number, number]
    if (float) {
      const buf = new Float32Array(4)
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, buf)
      rgb = [buf[0], buf[1], buf[2]]
    } else {
      const buf = new Uint8Array(4)
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf)
      rgb = [(buf[0] / 255) ** 2 * encMax, (buf[1] / 255) ** 2 * encMax, (buf[2] / 255) ** 2 * encMax]
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    return rgb
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.raf) cancelAnimationFrame(this.raf)
    this.raf = 0
    if (this.warmTimer) clearTimeout(this.warmTimer)
    this.warmTimer = 0
    this.renderedCb = null
    this.canvas.removeEventListener('webglcontextlost', this.onLost)
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored)
    if (!this.lost) {
      const gl = this.gl
      this.freeSource()
      for (const st of [this.screen, this.before, this.scratch]) this.freeState(st)
      for (const t of [this.readTarget, this.histTarget, this.tileTarget, this.smallTarget, this.pickTarget]) freeTarget(gl, t)
      for (const t of this.retiredLuts) gl.deleteTexture(t)
      gl.deleteTexture(this.lutTex)
      gl.deleteSampler(this.flatSampler)
      gl.deleteTexture(this.dummy2d)
      gl.deleteTexture(this.dummy3d)
      for (const p of [...this.mains.values(), this.copyProg, this.downProg, this.blurProg, this.pickProg]) gl.deleteProgram(p.prog)
      gl.deleteVertexArray(this.vao)
    }
    this.image = null
    this.src = null
  }
}
