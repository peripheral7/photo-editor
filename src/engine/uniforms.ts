// 편집값 → 셰이더 값. GL 을 모르는 순수 계산(시험하기 쉽게)
import { buildCurveLut, clamp, hslToRgb, isIdentityCurveSet, srgbToLinear, wbGains } from '../core/color'
import { defaultParams } from '../core/defaults'
import { hasPerspective, orientedSize, outputToOrientedMatrix, outputToSourceMatrix } from '../core/geometry'
import { HUE_CENTERS, MAX_MASKS, type GradeWheel, type LocalMask, type ResolvedParams } from '../core/types'
import { V_BLOOM, V_COLOR, V_DETAIL, V_FX, V_LOCAL, V_LUT, V_TONE } from './glsl/main'
import {
  CURVE_SIZE,
  COLOR_NOISE_CURVE,
  DETAIL_MIN_SCALE,
  GRADE_BALANCE,
  GRADE_CHROMA,
  GRAIN_CELLS_COARSE,
  GRAIN_CELLS_FINE,
  HSL_HUE_DEG,
  HUE_LUT_SIZE,
  LOD_BIAS,
} from './tuning'

export type UValue = number | number[] | Float32Array | Int32Array

/** 올린 원본의 성격 */
export interface SourceInfo {
  /** 원본 크기(방향 잡기 전, 줄이기 전) */
  width: number
  height: number
  /** 텍스처 크기(한계를 넘으면 줄어든다) */
  texW: number
  texH: number
  whiteLevel: number
  baseExposure: number
  /** 텍스처 값 → 선형 값 배율 */
  srcScale: number
  guideAScale: number
  /** 잔결 판 크기 */
  guideAW: number
  guideAH: number
  air: [number, number, number]
}

/** 그릴 곳: 결과 그림의 어느 부분을 어떤 판에 */
export interface Frame {
  targetW: number
  targetH: number
  /** 판 왼쪽 위의 결과 그림 좌표(그리는 화소) */
  originX: number
  originY: number
  /** 결과 그림 전체 크기(그리는 화소) */
  outW: number
  outH: number
  /** 결과 그림(원본 해상도) 1화소 = 그리는 화소 몇 개 */
  scale: number
  flipY: boolean
  premul: boolean
  /** 0 결과, 1 번짐용 밝은 곳 */
  outMode: 0 | 1
}

export interface ParamUniforms {
  u: Record<string, UValue>
  /** 필요한 묶음(확대율과 상관없는 것) */
  wantDetail: boolean
  wantLocal: boolean
  wantLut: boolean
  wantBloom: boolean
  wantTone: boolean
  wantColor: boolean
  wantFx: boolean
  curve: Float32Array | null
  curveKey: string
  hue: Float32Array
  hueKey: string
}

// ───────── Oklab(JS) ─────────

export function linearToOklab(r: number, g: number, b: number): [number, number, number] {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

/** 색 보정 바퀴 → Oklab 색 벡터(a, b) + 밝기 */
export function wheelVector(w: GradeWheel): [number, number, number] {
  if (w.s <= 0) return [0, 0, w.l / 100]
  const [r, g, b] = hslToRgb(w.h, 1, 0.5)
  const [, a, bb] = linearToOklab(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b))
  const n = Math.hypot(a, bb) || 1
  const k = (clamp(w.s, 0, 100) / 100) * GRADE_CHROMA
  return [(a / n) * k, (bb / n) * k, w.l / 100]
}

// ───────── 표 ─────────

/**
 * 색상 표(RGBA × HUE_LUT_SIZE): r 색상 이동(바퀴 수) g 채도 b 밝기 a 흑백 믹서. 칸 사이는 코사인으로 부드럽게 잇는다
 */
export function buildHueLut(hsl: ResolvedParams['hsl'], monoMix: number[]): Float32Array {
  const out = new Float32Array(HUE_LUT_SIZE * 4)
  const n = HUE_CENTERS.length
  for (let i = 0; i < HUE_LUT_SIZE; i++) {
    const hue = ((i + 0.5) / HUE_LUT_SIZE) * 360
    let k = n - 1
    for (let j = 0; j < n; j++) if (hue >= HUE_CENTERS[j]) k = j
    const k2 = (k + 1) % n
    const c0 = HUE_CENTERS[k]
    const c1 = k2 === 0 ? HUE_CENTERS[0] + 360 : HUE_CENTERS[k2]
    const t = (hue - c0) / (c1 - c0)
    const s = 0.5 - 0.5 * Math.cos(Math.PI * clamp(t, 0, 1))
    const mix = (a: number[]): number => ((a[k] ?? 0) * (1 - s) + (a[k2] ?? 0) * s) / 100
    out[i * 4] = (mix(hsl.hue) * HSL_HUE_DEG) / 360
    out[i * 4 + 1] = mix(hsl.sat)
    out[i * 4 + 2] = mix(hsl.lum)
    out[i * 4 + 3] = mix(monoMix)
  }
  return out
}

/** 곡선 표(RGBA × CURVE_SIZE): 항등과의 차이. 모두 항등이면 null */
export function buildCurveTable(curves: ResolvedParams['curves']): Float32Array | null {
  if (curves.every(isIdentityCurveSet)) return null
  const lut = buildCurveLut(curves, CURVE_SIZE)
  const out = new Float32Array(CURVE_SIZE * 4)
  for (let i = 0; i < CURVE_SIZE; i++) {
    const x = i / (CURVE_SIZE - 1)
    out[i * 4] = lut[i] - x
    out[i * 4 + 1] = lut[CURVE_SIZE + i] - x
    out[i * 4 + 2] = lut[2 * CURVE_SIZE + i] - x
  }
  return out
}

const anyNonZero = (a: number[]): boolean => a.some((x) => x !== 0)
const wheelOn = (w: GradeWheel): boolean => w.s > 0 || w.l !== 0

const rad = (deg: number): number => (deg * Math.PI) / 180

function maskUniforms(masks: LocalMask[], overlayId: string | null, u: Record<string, UValue>): boolean {
  const use = masks.filter((m) => m.on || m.id === overlayId).slice(0, MAX_MASKS)
  const geo = new Float32Array(MAX_MASKS * 4)
  const shape = new Float32Array(MAX_MASKS * 4)
  const kind = new Float32Array(MAX_MASKS * 4)
  const adjA = new Float32Array(MAX_MASKS * 4)
  const adjB = new Float32Array(MAX_MASKS * 4)
  let overlay = -1
  use.forEach((m, i) => {
    geo.set([m.x0, m.y0, m.x1, m.y1], i * 4)
    shape.set([m.rx, m.ry, rad(m.angle), clamp(m.feather, 0, 100) / 100], i * 4)
    kind.set([m.type === 'radial' ? 1 : 0, m.invert ? 1 : 0, 0, 0], i * 4)
    if (m.id === overlayId) overlay = i
    if (!m.on) return
    const a = m.adj
    const g = wbGains(clamp(a.temp, -100, 100), clamp(a.tint, -100, 100))
    adjA.set([a.contrast / 100, a.highlights / 100, a.shadows / 100, a.clarity / 100], i * 4)
    adjB.set([Math.log2(g[0]) + a.exposure, Math.log2(g[1]) + a.exposure, Math.log2(g[2]) + a.exposure, a.saturation / 100], i * 4)
  })
  u.uMaskCount = new Int32Array([use.length])
  u.uMaskOverlay = new Int32Array([overlay])
  u.uMaskGeo = geo
  u.uMaskShape = shape
  u.uMaskKind = kind
  u.uMaskAdjA = adjA
  u.uMaskAdjB = adjB
  return use.length > 0
}

/** 편집값에서 나오는 값(보는 위치와 무관) */
export function paramUniforms(
  p: ResolvedParams,
  src: SourceInfo,
  /** noGuides = 길잡이 판이 아직 없다(주변 밝기 대신 화소 밝기로 — 길잡이가 오면 다시 계산한다) */
  opts: { overlayId?: string | null; hasLut?: boolean; lutSize?: number; noGuides?: boolean } = {},
): ParamUniforms {
  const u: Record<string, UValue> = {}
  const wb = wbGains(clamp(p.wb.temp, -100, 100), clamp(p.wb.tint, -100, 100))
  const ev = 2 ** p.light.exposure
  u.uGain = [wb[0] * ev, wb[1] * ev, wb[2] * ev]
  u.uBaseGain = 2 ** src.baseExposure
  u.uWhite = Math.max(1, src.whiteLevel)
  u.uBase = new Int32Array([p.base === 'standard' ? 1 : 0])
  u.uAir = src.air
  u.uSrcScale = src.srcScale
  u.uGuideAScale = src.guideAScale
  u.uGuideATexel = [1 / src.guideAW, 1 / src.guideAH]

  u.uHighlights = p.light.highlights / 100
  u.uShadows = p.light.shadows / 100
  u.uContrast = p.light.contrast / 100
  u.uWhites = p.light.whites / 100
  u.uBlacks = p.light.blacks / 100
  u.uDehaze = p.presence.dehaze / 100
  u.uClarity = p.presence.clarity / 100
  u.uTexture = p.presence.texture / 100
  u.uVibrance = p.presence.vibrance / 100
  u.uSaturation = p.presence.saturation / 100

  const curve = buildCurveTable(p.curves)
  u.uCurveOn = curve ? 1 : 0

  const mono = clamp(p.monoAmount, 0, 1)
  u.uMono = mono
  const g = p.grading
  const gradeOn = wheelOn(g.shadows) || wheelOn(g.midtones) || wheelOn(g.highlights) || wheelOn(g.global)
  u.uGradeOn = gradeOn ? 1 : 0
  u.uGradeS = wheelVector(g.shadows)
  u.uGradeM = wheelVector(g.midtones)
  u.uGradeH = wheelVector(g.highlights)
  u.uGradeG = wheelVector(g.global)
  const blend = clamp(g.blending, 0, 100) / 100
  u.uGradeRange = [0.25 * (1 - blend), 0.42 + 0.58 * blend, 3 - 2 * blend, 2 ** ((-clamp(g.balance, -100, 100) / 100) * GRADE_BALANCE)]
  const hslOn = anyNonZero(p.hsl.hue) || anyNonZero(p.hsl.sat) || anyNonZero(p.hsl.lum)
  u.uColorOn = hslOn || p.presence.vibrance !== 0 || p.presence.saturation !== 0 || mono > 0 || gradeOn ? 1 : 0

  const wantLut = !!opts.hasLut && p.lutStrength > 0
  u.uLutStrength = wantLut ? clamp(p.lutStrength, 0, 1) : 0
  const n = opts.lutSize ?? 2
  u.uLutScale = [(n - 1) / n, 0.5 / n]

  const e = p.effects
  u.uFade = clamp(e.fade, 0, 100) / 100
  u.uVignette = [clamp(e.vignette, -100, 100) / 100, clamp(e.vignetteMid, 0, 100) / 100, clamp(e.vignetteRound, -100, 100) / 100, clamp(e.vignetteFeather, 0, 100) / 100]
  u.uBloomAmt = [clamp(e.glow, 0, 100) / 100, clamp(e.halation, 0, 100) / 100]

  const d = p.detail
  u.uSharpen = [clamp(d.sharpen, 0, 150) / 100, clamp(d.sharpenRadius, 0.5, 3), clamp(d.sharpenMasking, 0, 100) / 100]
  u.uNoise = [clamp(d.noise, 0, 100) / 100, 1 - (1 - clamp(d.colorNoise, 0, 100) / 100) ** COLOR_NOISE_CURVE]

  const wantLocal = maskUniforms(p.masks, opts.overlayId ?? null, u)
  const localTone = p.masks.some((m) => m.on && (m.adj.highlights !== 0 || m.adj.shadows !== 0 || m.adj.clarity !== 0))
  const tone = p.light.highlights !== 0 || p.light.shadows !== 0 || p.presence.clarity !== 0 || p.presence.dehaze !== 0 || localTone
  u.uUseGuideT = tone && !opts.noGuides ? 1 : 0
  u.uUseGuideA = p.presence.texture !== 0 || d.colorNoise > 0 ? 1 : 0

  return {
    u,
    wantDetail: d.sharpen > 0 || d.noise > 0 || d.colorNoise > 0,
    wantLocal,
    wantLut,
    wantBloom: e.glow > 0 || e.halation > 0,
    wantTone: tone || p.presence.texture !== 0,
    wantColor: u.uColorOn === 1 || p.masks.some((m) => m.on && m.adj.saturation !== 0),
    wantFx: e.vignette !== 0 || e.grain > 0,
    curve,
    curveKey: curve ? JSON.stringify(p.curves) : '',
    hue: buildHueLut(p.hsl, p.mono.mix),
    hueKey: JSON.stringify([p.hsl, p.mono.mix]),
  }
}

/** 기하 · 보는 위치에서 나오는 값 */
export function frameUniforms(p: ResolvedParams, src: SourceInfo, fr: Frame): Record<string, UValue> {
  const ori = orientedSize(p.geometry, src.width, src.height)
  const texScale = src.texW / src.width
  const e = p.effects
  const cellsT = clamp(e.grainSize, 0, 100) / 100
  // 알갱이 수는 로그로 잇는다(크기 감각이 고르게)
  const cells = Math.exp(Math.log(GRAIN_CELLS_FINE) * (1 - cellsT) + Math.log(GRAIN_CELLS_COARSE) * cellsT)
  return {
    uTargetSize: [fr.targetW, fr.targetH],
    uPxOrigin: [fr.originX, fr.originY],
    uOutSizePx: [fr.outW, fr.outH],
    uFlipY: fr.flipY ? 1 : 0,
    uPremul: fr.premul ? 1 : 0,
    uOutMode: new Int32Array([fr.outMode]),
    uDitherOrigin: new Int32Array([Math.round(fr.originX), Math.round(fr.originY)]),
    uOutToSrc: outputToSourceMatrix(p.geometry, src.width, src.height),
    uOutToOri: outputToOrientedMatrix(p.geometry, src.width, src.height),
    uOriSize: [ori.width, ori.height],
    uPxPerSrc: fr.scale,
    uLod: Math.max(0, Math.log2(texScale / fr.scale) + LOD_BIAS),
    uLodRaw: Math.log2(texScale / fr.scale) + LOD_BIAS,
    uPersp: hasPerspective(p.geometry) ? 1 : 0,
    uSrcTexel: [1 / src.width, 1 / src.height],
    // 알갱이 칸은 원본 화소 기준(자르거나 확대해도 그림에 붙은 크기가 같다)
    uGrain: [clamp(e.grain, 0, 100) / 100, (Math.max(ori.width, ori.height) * fr.scale) / cells, clamp(e.grainRough, 0, 100) / 100],
    uGrainColor: e.grainColor ? 1 - clamp(p.monoAmount, 0, 1) : 0,
  }
}

/**
 * 편집값 + 확대율 → 셰이더 변형. full=true 면 지역 톤 · 색 · 효과를 늘 넣은 한 벌을 쓴다
 * (작은 미리보기는 값마다 변형을 새로 만들지 않게)
 */
export function variantFor(pu: ParamUniforms, scale: number, outMode: 0 | 1, full = false): number {
  return (
    (pu.wantDetail && scale >= DETAIL_MIN_SCALE && outMode === 0 ? V_DETAIL : 0) |
    (pu.wantLocal ? V_LOCAL : 0) |
    (pu.wantLut ? V_LUT : 0) |
    (pu.wantBloom && outMode === 0 ? V_BLOOM : 0) |
    (pu.wantTone || full ? V_TONE : 0) |
    (pu.wantColor || full ? V_COLOR : 0) |
    ((pu.wantFx || full) && outMode === 0 ? V_FX : 0)
  )
}

/** 보정 전 보기: 기하와 기본 톤만 남긴 값 */
export function beforeParams(p: Pick<ResolvedParams, 'geometry' | 'base'>): ResolvedParams {
  const d = defaultParams()
  return {
    v: 1,
    wb: d.wb,
    light: d.light,
    presence: d.presence,
    hsl: d.hsl,
    grading: d.grading,
    mono: d.mono,
    detail: d.detail,
    effects: d.effects,
    geometry: p.geometry,
    masks: [],
    lut: d.lut,
    base: p.base,
    curves: [],
    monoAmount: 0,
    lutStrength: 0,
  }
}
