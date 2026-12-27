// 기본 밝기(baseExposure) · 촬영 색온도 추정(순수 계산, DOM 없음)
import { baseCurve, clamp, LUMA_B, LUMA_G, LUMA_R, srgbToLinear } from '../core/color'

/** 계약: baseExposure 는 이 범위 안 */
export const BASE_EV_MIN = -1
export const BASE_EV_MAX = 3
/** 미리보기도 DNG 태그도 없을 때 센서 여유 위에 더하는 기본값(EV) — 카메라가 숨겨 두는 여유의 흔한 크기 */
const DEFAULT_LIFT = 0.4
const SAMPLE_TARGET = 200_000
const MATCH_POINTS = [0.3, 0.5, 0.7]

export interface Percentiles {
  /** 오름차순 밝기 표본(선형, 0..1) */
  sorted: Float32Array
}

export function percentile(p: Percentiles, q: number): number {
  const n = p.sorted.length
  if (n === 0) return 0
  const f = clamp(q, 0, 1) * (n - 1)
  const i = Math.floor(f)
  const j = Math.min(i + 1, n - 1)
  return p.sorted[i] + (p.sorted[j] - p.sorted[i]) * (f - i)
}

/** 선형 16비트 RGB(A) 에서 밝기 표본을 뽑아 정렬. black = 버퍼의 0점(음수 밝기는 0 으로) */
export function lumaSamplesU16(data: Uint16Array, channels: number, black = 0): Percentiles {
  const pixels = Math.floor(data.length / channels)
  const step = Math.max(1, Math.floor(pixels / SAMPLE_TARGET))
  const out = new Float32Array(Math.ceil(pixels / step))
  let n = 0
  const k = 1 / (65535 - black)
  for (let p = 0; p < pixels; p += step) {
    const i = p * channels
    const y = (LUMA_R * data[i] + LUMA_G * data[i + 1] + LUMA_B * data[i + 2] - black) * k
    out[n++] = y > 0 ? y : 0
  }
  const sorted = out.subarray(0, n)
  sorted.sort()
  return { sorted }
}

/** sRGB 8비트 RGBA(미리보기 JPEG)에서 선형 밝기 표본 */
export function lumaSamplesRgba8(data: Uint8ClampedArray | Uint8Array): Percentiles {
  const lut = new Float32Array(256)
  for (let i = 0; i < 256; i++) lut[i] = srgbToLinear(i / 255)
  const pixels = data.length >> 2
  const step = Math.max(1, Math.floor(pixels / SAMPLE_TARGET))
  const out = new Float32Array(Math.ceil(pixels / step))
  let n = 0
  for (let p = 0; p < pixels; p += step) {
    const i = p << 2
    out[n++] = LUMA_R * lut[data[i]] + LUMA_G * lut[data[i + 1]] + LUMA_B * lut[data[i + 2]]
  }
  const sorted = out.subarray(0, n)
  sorted.sort()
  return { sorted }
}

/** 엔진이 그릴 밝기: 2^ev 를 곱하고 기본 톤(whiteLevel = 2^ev)을 지난 값 */
const rendered = (x: number, ev: number): number => {
  const k = Math.pow(2, ev)
  return baseCurve(x * k, Math.max(k, 1))
}

/** rendered(x, ev) = target 이 되는 ev */
function solveEv(x: number, target: number, lo: number, hi: number): number {
  if (x <= 0 || target <= 0) return NaN
  if (rendered(x, lo) >= target) return lo
  if (rendered(x, hi) <= target) return hi
  let a = lo
  let b = hi
  for (let i = 0; i < 40; i++) {
    const mid = (a + b) / 2
    if (rendered(x, mid) < target) a = mid
    else b = mid
  }
  return (a + b) / 2
}

export interface BaseExposureInput {
  /** 푼 RAW 의 밝기 표본 */
  raw: Percentiles
  /** 센서 여유(EV) — developCamera 의 headroomEV */
  headroomEV: number
  /** 내장 JPEG 의 밝기 표본 */
  preview?: Percentiles
  /** DNG BaselineExposure 태그(EV). 없으면 생략 */
  dngBaseline?: number
}

export interface BaseExposure {
  baseExposure: number
  whiteLevel: number
  /** 무엇으로 정했는가 */
  source: 'preview' | 'dng' | 'default'
}

/**
 * RAW 를 어둡게(여유를 남겨) 푼 만큼 되돌리는 값.
 * 내장 JPEG 이 있으면 기본 톤을 지난 중간 밝기가 그것과 같아지게 맞춘다(카메라가 보여 준 밝기로 열린다).
 */
export function estimateBaseExposure(input: BaseExposureInput): BaseExposure {
  const head = Number.isFinite(input.headroomEV) ? Math.max(0, input.headroomEV) : 0
  const lo = Math.max(BASE_EV_MIN, head - 1)
  const hi = Math.min(BASE_EV_MAX, head + 2.5)
  const finish = (ev: number, source: BaseExposure['source']): BaseExposure => {
    const baseExposure = Math.round(clamp(ev, Math.min(lo, hi), hi) * 1000) / 1000
    return { baseExposure, whiteLevel: Math.max(1, Math.pow(2, baseExposure)), source }
  }
  if (input.preview && input.preview.sorted.length > 64 && input.raw.sorted.length > 64) {
    const evs: number[] = []
    for (const q of MATCH_POINTS) {
      const ev = solveEv(percentile(input.raw, q), percentile(input.preview, q), lo, hi)
      if (Number.isFinite(ev)) evs.push(ev)
    }
    if (evs.length > 0) {
      evs.sort((a, b) => a - b)
      return finish(evs[Math.floor(evs.length / 2)], 'preview')
    }
  }
  if (input.dngBaseline !== undefined && Number.isFinite(input.dngBaseline) && input.dngBaseline > -10 && input.dngBaseline < 10) {
    return finish(head + input.dngBaseline, 'dng')
  }
  return finish(head + DEFAULT_LIFT, 'default')
}

// ───────── 촬영 색온도 ─────────

const SRGB_TO_XYZ = [
  [0.4124564, 0.3575761, 0.1804375],
  [0.2126729, 0.7151522, 0.072175],
  [0.0193339, 0.119192, 0.9503041],
]

/** 색도 xy → 상관 색온도(K). Hernández-Andrés 근사 */
export function xyToKelvin(x: number, y: number): number {
  const n = (x - 0.3366) / (y - 0.1735)
  const k = -949.86315 + 6253.80338 * Math.exp(-n / 0.92159) + 28.70599 * Math.exp(-n / 0.20039) + 0.00004 * Math.exp(-n / 0.07125)
  return k
}

export interface KelvinInput {
  /** 촬영 화이트밸런스 배율(r g b …) */
  camMul: readonly number[]
  /** 낮빛(D65) 배율 — 디코드 전 pre_mul */
  dayMul: readonly number[]
  /** 카메라 → 선형 sRGB(3×3 이상) */
  rgbCam: readonly (readonly number[])[]
}

/**
 * 촬영 광원의 색온도 추정. 광원 흰색이 낮빛 기준 카메라에 찍힌 값 = dayMul / camMul → sRGB → xy.
 * 구할 수 없으면 undefined
 */
export function asShotKelvin(input: KelvinInput): number | undefined {
  const cam: number[] = []
  for (let c = 0; c < 3; c++) {
    const a = input.camMul[c]
    const d = input.dayMul[c]
    if (!(a > 0) || !(d > 0) || !Number.isFinite(a) || !Number.isFinite(d)) return undefined
    cam.push(d / a)
  }
  const rgb = [0, 1, 2].map((r) => {
    const row = input.rgbCam[r]
    if (!row) return NaN
    const sum = row[0] + row[1] + row[2]
    return (row[0] * cam[0] + row[1] * cam[1] + row[2] * cam[2]) / (Math.abs(sum) > 1e-6 ? sum : 1)
  })
  if (rgb.some((v) => !Number.isFinite(v))) return undefined
  const X = SRGB_TO_XYZ[0][0] * rgb[0] + SRGB_TO_XYZ[0][1] * rgb[1] + SRGB_TO_XYZ[0][2] * rgb[2]
  const Y = SRGB_TO_XYZ[1][0] * rgb[0] + SRGB_TO_XYZ[1][1] * rgb[1] + SRGB_TO_XYZ[1][2] * rgb[2]
  const Z = SRGB_TO_XYZ[2][0] * rgb[0] + SRGB_TO_XYZ[2][1] * rgb[1] + SRGB_TO_XYZ[2][2] * rgb[2]
  const sum = X + Y + Z
  if (!(sum > 0) || !(Y > 0)) return undefined
  const k = xyToKelvin(X / sum, Y / sum)
  if (!Number.isFinite(k) || k < 1500 || k > 20000) return undefined
  return Math.round(k / 10) * 10
}
