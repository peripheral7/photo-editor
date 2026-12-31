// 큰 16비트 원본을 미리 다듬은 자료 — 줄인 대신 판 · 분석용 작은 그림 · 길잡이 판.
// 화면 스레드에서 만들면 멈추므로, 디코드 워커가 prepareSource 로 만들어 그림에 붙여 둔다(attachPrepared).
// 엔진은 setImage 에서 붙어 있는 것을 바로 쓰고, 없으면 그 자리에서 대신 판만 만든다(길잡이는 뒤에).
// 순수 계산(DOM · GL 없음) — 워커에서도 돈다.
import { srgbToLinear } from '../core/color'
import type { AnalysisImage, DecodedImage } from '../core/types'
import { buildGuides, type GuideMaps } from './guides'
import { u16HalfLut } from './half'
import { GUIDE_EDGE, PROXY_EDGE } from './tuning'

export interface Prepared {
  /** 대신 판 = 원본을 이 정수 배로 줄인 것 */
  factor: number
  width: number
  height: number
  /** 대신 판 화소: 선형 RGBA half(올릴 꼴 그대로). 원본에 0점이 있으면 음수도 담긴다 */
  half: Uint16Array
  /** 작은 그림(긴 변 GUIDE_EDGE): 선형 RGB, baseExposure 를 곱하기 전. 평균한 뒤 0 에서 자른 값 */
  small: AnalysisImage
  /** 길잡이 판 — 만들 때 준 baseExposure 기준. 안 만들었으면 null */
  guides: GuideMaps | null
  baseExposure: number
}

/** 이보다 긴 변이 큰 16비트 원본만 대신 판을 쓴다 */
export const needsProxy = (width: number, height: number): boolean => Math.max(width, height) > PROXY_EDGE

export const proxyFactor = (width: number, height: number): number => Math.max(1, Math.ceil(Math.max(width, height) / PROXY_EDGE))

/** 작은 그림 크기(엔진이 길잡이용으로 읽던 크기와 같다) */
export function smallSize(width: number, height: number, maxEdge: number = GUIDE_EDGE): { width: number; height: number } {
  const k = Math.min(1, maxEdge / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) }
}

/**
 * 넓이 평균으로 줄이기(선형 RGB 실수). 칸에 걸친 만큼만 센다
 */
export function areaResample(src: AnalysisImage, w: number, h: number): AnalysisImage {
  const sw = src.width
  const sh = src.height
  if (sw === w && sh === h) return { width: w, height: h, data: src.data.slice() }
  const fx = sw / w
  const fy = sh / h
  // 가로 먼저
  const tmp = new Float32Array(w * sh * 3)
  // 결과 칸마다 겹치는 원본 칸과 무게를 먼저 구해 두고 줄 단위로 훑는다
  const cell: number[] = []
  const from: number[] = []
  const weight: number[] = []
  for (let x = 0; x < w; x++) {
    const a = x * fx
    const b = Math.min(sw, (x + 1) * fx)
    const i0 = Math.floor(a)
    const i1 = Math.min(sw - 1, Math.ceil(b) - 1)
    const inv = 1 / (b - a)
    for (let i = i0; i <= i1; i++) {
      const wt = (Math.min(b, i + 1) - Math.max(a, i)) * inv
      if (wt <= 0) continue
      cell.push(x * 3)
      from.push(i * 3)
      weight.push(wt)
    }
  }
  const data = src.data
  const taps = weight.length
  for (let y = 0; y < sh; y++) {
    const s = y * sw * 3
    const d = y * w * 3
    for (let t = 0; t < taps; t++) {
      const si = s + from[t]
      const di = d + cell[t]
      const wt = weight[t]
      tmp[di] += data[si] * wt
      tmp[di + 1] += data[si + 1] * wt
      tmp[di + 2] += data[si + 2] * wt
    }
  }
  const out = new Float32Array(w * h * 3)
  for (let y = 0; y < h; y++) {
    const a = y * fy
    const b = Math.min(sh, (y + 1) * fy)
    const j0 = Math.floor(a)
    const j1 = Math.min(sh - 1, Math.ceil(b) - 1)
    const inv = 1 / (b - a)
    const d = y * w * 3
    for (let j = j0; j <= j1; j++) {
      const wt = (Math.min(b, j + 1) - Math.max(a, j)) * inv
      if (wt <= 0) continue
      const s = j * w * 3
      for (let k = 0; k < w * 3; k++) out[d + k] += tmp[s + k] * wt
    }
  }
  return { width: w, height: h, data: out }
}

export interface PrepareOptions {
  /** 길잡이 판도 만든다(워커에서만 — 수십 ms 걸린다) */
  guides?: boolean
  baseExposure?: number
  /** 선형 원본의 0점(PixelSource.black). 평균은 부호째 하고 작은 그림만 0 에서 자른다 */
  black?: number
}

/**
 * 16비트 RGB(A) 원본 → 대신 판(정수 배 상자 평균) · 작은 그림 · (바라면) 길잡이 판.
 * 화소를 한 번씩만 읽는다(2,400만 화소에 0.1초 안팎)
 */
export function prepareSource(data: Uint16Array, channels: 3 | 4, linear: boolean, width: number, height: number, opts: PrepareOptions = {}): Prepared {
  const f = proxyFactor(width, height)
  const pw = Math.max(1, Math.floor(width / f))
  const ph = Math.max(1, Math.floor(height / f))
  const half = new Uint16Array(pw * ph * 4)
  const black = linear && opts.black && opts.black > 0 && opts.black < 65535 ? Math.round(opts.black) : 0
  // 줄인 평균은 저장 값(0..65535) 그대로 → 표가 0점을 빼 준다
  const lut = u16HalfLut(true, black)
  const small = smallSize(width, height)
  const sAcc = new Float64Array(small.width * small.height * 3)
  const sCnt = new Uint32Array(small.width * small.height)
  // 대신 판 열 → 작은 그림 열
  const sx = new Int32Array(pw)
  for (let x = 0; x < pw; x++) sx[x] = Math.min(small.width - 1, Math.floor(((x + 0.5) * small.width) / pw))
  const acc = linear ? new Uint32Array(pw * 3) : new Float64Array(pw * 3)
  const toLin = linear ? null : new Float32Array(65536)
  if (toLin) for (let i = 0; i < 65536; i++) toLin[i] = srgbToLinear(i / 65535) * 65535
  const inv = 1 / (f * f)
  for (let py = 0; py < ph; py++) {
    acc.fill(0)
    for (let dy = 0; dy < f; dy++) {
      let i = (py * f + dy) * width * channels
      if (toLin) {
        for (let px = 0, o = 0; px < pw; px++, o += 3) {
          let r = 0
          let g = 0
          let b = 0
          for (let dx = 0; dx < f; dx++) {
            r += toLin[data[i]]
            g += toLin[data[i + 1]]
            b += toLin[data[i + 2]]
            i += channels
          }
          acc[o] += r
          acc[o + 1] += g
          acc[o + 2] += b
        }
      } else {
        for (let px = 0, o = 0; px < pw; px++, o += 3) {
          let r = 0
          let g = 0
          let b = 0
          for (let dx = 0; dx < f; dx++) {
            r += data[i]
            g += data[i + 1]
            b += data[i + 2]
            i += channels
          }
          acc[o] += r
          acc[o + 1] += g
          acc[o + 2] += b
        }
      }
    }
    const sy = Math.min(small.height - 1, Math.floor(((py + 0.5) * small.height) / ph))
    let d = py * pw * 4
    for (let px = 0, o = 0; px < pw; px++, o += 3, d += 4) {
      const r = acc[o] * inv
      const g = acc[o + 1] * inv
      const b = acc[o + 2] * inv
      half[d] = lut[(r + 0.5) | 0]
      half[d + 1] = lut[(g + 0.5) | 0]
      half[d + 2] = lut[(b + 0.5) | 0]
      half[d + 3] = 0x3c00
      const s = sy * small.width + sx[px]
      sAcc[s * 3] += r
      sAcc[s * 3 + 1] += g
      sAcc[s * 3 + 2] += b
      sCnt[s]++
    }
  }
  const sData = new Float32Array(small.width * small.height * 3)
  const span = 1 / (65535 - black)
  for (let s = 0; s < sCnt.length; s++) {
    if (sCnt[s] === 0) continue
    const k = 1 / sCnt[s]
    // 평균한 뒤에만 0 에서 자른다
    sData[s * 3] = Math.max(0, (sAcc[s * 3] * k - black) * span)
    sData[s * 3 + 1] = Math.max(0, (sAcc[s * 3 + 1] * k - black) * span)
    sData[s * 3 + 2] = Math.max(0, (sAcc[s * 3 + 2] * k - black) * span)
  }
  const img: AnalysisImage = { width: small.width, height: small.height, data: sData }
  const baseExposure = opts.baseExposure ?? 0
  return { factor: f, width: pw, height: ph, half, small: img, guides: opts.guides ? buildGuides(scaled(img, 2 ** baseExposure)) : null, baseExposure }
}

/** 값에 배율을 곱한 사본 */
export function scaled(img: AnalysisImage, k: number): AnalysisImage {
  if (k === 1) return img
  const data = new Float32Array(img.data.length)
  for (let i = 0; i < data.length; i++) data[i] = img.data[i] * k
  return { width: img.width, height: img.height, data }
}

/** 워커 → 화면 스레드로 넘길 때 같이 옮길 버퍼 */
export function preparedBuffers(p: Prepared): ArrayBuffer[] {
  const list: ArrayBuffer[] = [p.half.buffer as ArrayBuffer, p.small.data.buffer as ArrayBuffer]
  if (p.guides) list.push(p.guides.tone.buffer as ArrayBuffer, p.guides.haze.buffer as ArrayBuffer)
  return list
}

const attached = new WeakMap<DecodedImage, Prepared>()

/** 그림에 미리 다듬은 자료를 붙인다(DecodedImage 는 그대로 둔다) */
export function attachPrepared(img: DecodedImage, p: Prepared): void {
  attached.set(img, p)
}

/** 붙어 있는 자료 — 크기가 그림과 맞을 때만 */
export function preparedFor(img: DecodedImage): Prepared | undefined {
  const p = attached.get(img)
  if (!p) return undefined
  const f = proxyFactor(img.width, img.height)
  if (p.factor !== f || p.width !== Math.floor(img.width / f) || p.height !== Math.floor(img.height / f) || p.half.length !== p.width * p.height * 4) return undefined
  return p
}
