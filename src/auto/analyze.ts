// 분석 — 작은 선형 그림에서 밝기 · 색 · 장면 성격을 잰다. 밝기는 기본 톤을 지난 「표시 밝기」 기준.
import { baseCurve, clamp, luma, solveWb, wbGains } from '../core/color'
import type { AnalysisImage, ImageMeta, ImageStats } from '../core/types'
import { ANALYZE, SCENE, WB } from './constants'
import { enc, histPct, MODEL, ramp, SAMPLE_STRIDE } from './model'

export interface AnalyzeOptions {
  meta?: ImageMeta
  /** 생략하면 1 을 넘는 값이 있는지로 가린다 */
  linearSource?: boolean
  /** DecodedImage.whiteLevel — 생략하면 가장 큰 값으로 어림 */
  whiteLevel?: number
  /** 예측 모델 표본 수(엔진과 맞춰 볼 때 늘린다) */
  sampleMax?: number
}

export interface Percentiles {
  p001: number
  p01: number
  p05: number
  p25: number
  p50: number
  p75: number
  p90: number
  p95: number
  p99: number
  p999: number
}

export type Chroma = [number, number]

export interface WbEstimate {
  /** 회색 세계 · 회색 가장자리 · 무채색 무리 · 밝은 곳 */
  gray: Chroma
  edge: Chroma
  cluster: Chroma
  bright: Chroma
  /** 고른 추정(무채색이어야 할 색의 좌표) */
  cast: Chroma
  magnitude: number
  confidence: number
  /** 치우침이 따뜻한 쪽인지 */
  warm: boolean
  /** 전체 색의 따뜻한 정도(+ 따뜻) */
  warmth: number
  /** 다 고칠 때의 값 */
  temp: number
  tint: number
  brightTemp: number
  brightTint: number
  clusterMass: number
  originMass: number
  clusterSpread: number
}

export interface SceneScores {
  night: number
  lowKey: number
  highKey: number
  under: number
  over: number
  backlit: number
  haze: number
  /** 저녁 · 실내처럼 장면 자체가 어두운 정도 */
  dusk: number
}

export interface Stats extends ImageStats {
  v: 1
  empty: boolean
  width: number
  height: number
  linearSource: boolean
  whiteLevel: number
  iso: number | null
  /** 촬영값으로 어림한 장면 밝기(EV100). 조리개 · 셔터 · ISO 를 다 알 때만 */
  sceneEv: number | null
  /** 표시 밝기 분위수 */
  pct: Percentiles
  mean: number
  /** 로그 평균이 중간 회색에서 몇 EV 인지 */
  logMeanEv: number
  clipHigh: number
  clipLow: number
  /** 원본 한계에 닿은 비율(복구 못 함) */
  srcClip: number
  /** 대비 폭 p95 − p05 */
  span: number
  rangeEv: number
  brightFrac: number
  darkFrac: number
  centerMean: number
  saturation: number
  /** 채도 90% — 가장 진한 색 */
  satTop: number
  colorfulness: number
  /** 흰 배경(문서 · 제품) 같은 정도 0..1 */
  paper: number
  wb: WbEstimate
  skin: number
  /** 피부 영역의 평균 표시 밝기 */
  skinLuma: number
  sky: number
  green: number
  /** 어두운 채널 / 대기광 */
  veil: number
  airlight: number
  noiseEst: number
  /** 0..1 */
  noise: number
  scores: SceneScores
  flags: { night: boolean; backlit: boolean; highKey: boolean; lowKey: boolean; hazy: boolean }
  samples: Float32Array
  sampleCount: number
  /** 다시 분석할 때 쓰는 원본 */
  source: AnalysisImage
}

const zeroPct = (): Percentiles => ({ p001: 0, p01: 0, p05: 0, p25: 0, p50: 0, p75: 0, p90: 0, p95: 0, p99: 0, p999: 0 })

const emptyWb = (): WbEstimate => ({
  gray: [0, 0],
  edge: [0, 0],
  cluster: [0, 0],
  bright: [0, 0],
  cast: [0, 0],
  magnitude: 0,
  confidence: 0,
  warm: false,
  warmth: 0,
  temp: 0,
  tint: 0,
  brightTemp: 0,
  brightTint: 0,
  clusterMass: 0,
  originMass: 0,
  clusterSpread: 0,
})

function emptyStats(img: AnalysisImage): Stats {
  return {
    v: 1,
    empty: true,
    width: 0,
    height: 0,
    linearSource: false,
    whiteLevel: 1,
    iso: null,
    sceneEv: null,
    pct: zeroPct(),
    mean: 0,
    logMeanEv: 0,
    clipHigh: 0,
    clipLow: 0,
    srcClip: 0,
    span: 0,
    rangeEv: 0,
    brightFrac: 0,
    darkFrac: 0,
    centerMean: 0,
    saturation: 0,
    satTop: 0,
    colorfulness: 0,
    paper: 0,
    wb: emptyWb(),
    skin: 0,
    skinLuma: 0,
    sky: 0,
    green: 0,
    veil: 0,
    airlight: 1,
    noiseEst: 0,
    noise: 0,
    scores: { night: 0, lowKey: 0, highKey: 0, under: 0, over: 0, backlit: 0, haze: 0, dusk: 0 },
    flags: { night: false, backlit: false, highKey: false, lowKey: false, hazy: false },
    samples: new Float32Array(0),
    sampleCount: 0,
    source: img,
  }
}

// 상자 흐림(가로 · 세로 두 번)
function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  if (r < 1) return src.slice()
  const tmp = new Float32Array(src.length)
  const out = new Float32Array(src.length)
  for (let y = 0; y < h; y++) {
    const row = y * w
    let sum = 0
    let cnt = 0
    for (let x = 0; x <= Math.min(r, w - 1); x++) {
      sum += src[row + x]
      cnt++
    }
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / cnt
      const add = x + r + 1
      const sub = x - r
      if (add < w) {
        sum += src[row + add]
        cnt++
      }
      if (sub >= 0) {
        sum -= src[row + sub]
        cnt--
      }
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0
    let cnt = 0
    for (let y = 0; y <= Math.min(r, h - 1); y++) {
      sum += tmp[y * w + x]
      cnt++
    }
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / cnt
      const add = y + r + 1
      const sub = y - r
      if (add < h) {
        sum += tmp[add * w + x]
        cnt++
      }
      if (sub >= 0) {
        sum -= tmp[sub * w + x]
        cnt--
      }
    }
  }
  return out
}

// 창 최솟값(가로 · 세로)
function minFilter(src: Float32Array, w: number, h: number, r: number): Float32Array {
  if (r < 1) return src.slice()
  const tmp = new Float32Array(src.length)
  const out = new Float32Array(src.length)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = Infinity
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) m = Math.min(m, src[y * w + k])
      tmp[y * w + x] = m
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = Infinity
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) m = Math.min(m, tmp[k * w + x])
      out[y * w + x] = m
    }
  return out
}

// 자기 자신을 길잡이로 한 guided filter 계수: 큰 경계는 지키고(a→1) 결은 평균(a→0)
function selfGuide(L: Float32Array, w: number, h: number, r: number, edgeVar: number): { a: Float32Array; b: Float32Array } {
  const n = w * h
  const sq = new Float32Array(n)
  for (let i = 0; i < n; i++) sq[i] = L[i] * L[i]
  const mean = boxBlur(L, w, h, r)
  const mean2 = boxBlur(sq, w, h, r)
  const a = new Float32Array(n)
  const b = new Float32Array(n)
  const e2 = edgeVar * edgeVar
  for (let i = 0; i < n; i++) {
    const v = Math.max(0, mean2[i] - mean[i] * mean[i])
    const k = (v * v) / (v * v + e2)
    a[i] = k
    b[i] = (1 - k) * mean[i]
  }
  return { a: boxBlur(a, w, h, r), b: boxBlur(b, w, h, r) }
}

// 대기광: 어두운 채널이 가장 밝은 곳의 색(회색 쪽으로 조금)
function estimateAir(rgb: Float32Array, n: number, dark: Float32Array): [number, number, number] {
  let mx = 0
  for (let i = 0; i < n; i++) if (dark[i] > mx) mx = dark[i]
  if (mx <= 0) return [1, 1, 1]
  const bins = new Uint32Array(1024)
  for (let i = 0; i < n; i++) bins[Math.min(1023, Math.floor((dark[i] / mx) * 1023))]++
  const need = Math.max(8, Math.floor(n * MODEL.AIR_TOP))
  let acc = 0
  let cut = 1023
  for (; cut > 0; cut--) {
    acc += bins[cut]
    if (acc >= need) break
  }
  const thr = (cut / 1023) * mx
  let r = 0
  let g = 0
  let b = 0
  let c = 0
  for (let i = 0; i < n; i++) {
    if (dark[i] < thr) continue
    r += rgb[i * 3]
    g += rgb[i * 3 + 1]
    b += rgb[i * 3 + 2]
    c++
  }
  if (c === 0) return [1, 1, 1]
  r /= c
  g /= c
  b /= c
  const y = luma(r, g, b)
  r += (y - r) * ANALYZE.AIR_GRAY_MIX
  g += (y - g) * ANALYZE.AIR_GRAY_MIX
  b += (y - b) * ANALYZE.AIR_GRAY_MIX
  const floor = Math.max(MODEL.AIR_MIN, Math.max(r, g, b, 1e-4) * 0.5)
  return [Math.max(r, floor), Math.max(g, floor), Math.max(b, floor)]
}

// 대기광으로 나눈 어두운 채널(0..1)을 화소 최솟값을 길잡이로 다듬은 것
function hazeMap(rgb: Float32Array, w: number, h: number, rd: number, rg: number, air: readonly number[]): Float32Array {
  const n = w * h
  const m = new Float32Array(n)
  for (let i = 0; i < n; i++) m[i] = clamp(Math.min(rgb[i * 3] / air[0], rgb[i * 3 + 1] / air[1], rgb[i * 3 + 2] / air[2]), 0, 1)
  const dark = minFilter(m, w, h, rd)
  const mm = new Float32Array(n)
  const md = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    mm[i] = m[i] * m[i]
    md[i] = m[i] * dark[i]
  }
  const meanM = boxBlur(m, w, h, rg)
  const meanD = boxBlur(dark, w, h, rg)
  const meanMM = boxBlur(mm, w, h, rg)
  const meanMD = boxBlur(md, w, h, rg)
  const ha = new Float32Array(n)
  const hb = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const a = clamp((meanMD[i] - meanM[i] * meanD[i]) / (Math.max(0, meanMM[i] - meanM[i] * meanM[i]) + MODEL.DARK_EPS), 0, 1)
    ha[i] = a
    hb[i] = meanD[i] - a * meanM[i]
  }
  const ha2 = boxBlur(ha, w, h, rg)
  const hb2 = boxBlur(hb, w, h, rg)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = clamp(Math.min(ha2[i] * m[i] + hb2[i], m[i]), 0, 1)
  return out
}

const hueOf = (r: number, g: number, b: number): [number, number, number] => {
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  const d = mx - mn
  if (mx <= 1e-6 || d <= 1e-6) return [0, 0, mx]
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  h *= 60
  if (h < 0) h += 360
  return [h, d / mx, mx]
}

const inRange = (r: readonly number[], x: number): boolean => x >= r[0] && x <= r[1]

const chromaToRgb = (c: Chroma): [number, number, number] => [Math.exp(c[0]), 1, Math.exp(c[1])]

/** 촬영값의 EV100 = log2(N² / t) − log2(ISO / 100). 셋 중 하나라도 없으면 null */
function exposureEv(meta: ImageMeta | undefined): number | null {
  const { iso, shutter, aperture } = meta ?? {}
  if (!(iso && iso > 0 && shutter && shutter > 0 && aperture && aperture > 0)) return null
  return Math.log2((aperture * aperture) / shutter) - Math.log2(iso / 100)
}

export function analyzeImage(img: AnalysisImage, opts: AnalyzeOptions = {}): Stats {
  const w = Math.max(0, Math.floor(img?.width ?? 0))
  const h = Math.max(0, Math.floor(img?.height ?? 0))
  const n = w * h
  if (!n || !img.data || img.data.length < n * 3) return emptyStats(img)

  // 값 정리 + 밝기
  const rgb = new Float32Array(n * 3)
  const lum = new Float32Array(n)
  let maxV = 0
  for (let i = 0; i < n * 3; i++) {
    const v = img.data[i]
    const c = v > 0 ? (v < ANALYZE.VALUE_MAX ? v : ANALYZE.VALUE_MAX) : 0
    rgb[i] = c
    if (c > maxV) maxV = c
  }
  const linear = opts.linearSource ?? maxV > ANALYZE.LINEAR_DETECT
  const white = linear ? clamp(opts.whiteLevel && opts.whiteLevel > 0 ? opts.whiteLevel : maxV, 1, ANALYZE.WHITE_MAX) : 1
  const srcLimit = white * ANALYZE.SRC_CLIP

  // 표시 밝기
  const L = new Float32Array(n)
  const scale = new Float32Array(n)
  const hist = new Uint32Array(ANALYZE.HIST_BINS)
  let sumL = 0
  let sumLog = 0
  let clipHigh = 0
  let clipLow = 0
  let srcClip = 0
  let bright = 0
  let dark = 0
  let dim = 0
  for (let i = 0; i < n; i++) {
    const r = rgb[i * 3]
    const g = rgb[i * 3 + 1]
    const b = rgb[i * 3 + 2]
    const y = luma(r, g, b)
    lum[i] = y
    const yd = linear ? baseCurve(y, white) : Math.min(y, 1)
    const s = y > 1e-7 ? yd / y : 1
    scale[i] = s
    const l = enc(yd)
    L[i] = l
    hist[Math.min(ANALYZE.HIST_BINS - 1, (l * ANALYZE.HIST_BINS) | 0)]++
    sumL += l
    sumLog += Math.log2(Math.max(yd, 1e-4))
    const top = Math.max(r, g, b)
    if (top * s >= ANALYZE.CLIP_HIGH) clipHigh++
    if (top >= srcLimit) srcClip++
    if (l <= ANALYZE.CLIP_LOW) clipLow++
    if (l >= ANALYZE.BRIGHT_LEVEL) bright++
    if (l <= ANALYZE.DARK_LEVEL) dark++
    if (l <= ANALYZE.DIM_LEVEL) dim++
  }
  const q = (x: number): number => histPct(hist, n, x)
  const pct: Percentiles = {
    p001: q(0.001),
    p01: q(0.01),
    p05: q(0.05),
    p25: q(0.25),
    p50: q(0.5),
    p75: q(0.75),
    p90: q(0.9),
    p95: q(0.95),
    p99: q(0.99),
    p999: q(0.999),
  }
  const mean = sumL / n
  const span = pct.p95 - pct.p05

  // 가운데 가중 밝기
  let cSum = 0
  let cW = 0
  const sig = ANALYZE.CENTER_SIGMA * Math.min(w, h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dx = x - (w - 1) / 2
      const dy = y - (h - 1) / 2
      const wt = Math.exp(-(dx * dx + dy * dy) / (2 * sig * sig))
      cSum += L[y * w + x] * wt
      cW += wt
    }
  const centerMean = cW ? cSum / cW : mean

  // ── 화이트밸런스 후보 ──
  const candX = new Float32Array(n)
  const candY = new Float32Array(n)
  const candL = new Float32Array(n)
  let nc = 0
  let gx = 0
  let gy = 0
  const B = WB.CHROMA_BINS
  const R = WB.CHROMA_RANGE
  const ch = new Float32Array(B * B)
  const brightLo = q(WB.BRIGHT_BAND)
  let bx = 0
  let by = 0
  let bn = 0
  for (let i = 0; i < n; i++) {
    const l = L[i]
    if (l < WB.CAND_LO || l > WB.CAND_HI) continue
    const r = rgb[i * 3]
    const g = rgb[i * 3 + 1]
    const b = rgb[i * 3 + 2]
    if (Math.min(r, g, b) < 1e-4 || Math.max(r, g, b) >= srcLimit) continue
    const x = Math.log(r / g)
    const y = Math.log(b / g)
    candX[nc] = x
    candY[nc] = y
    candL[nc] = l
    nc++
    gx += x
    gy += y
    if (l >= brightLo) {
      bx += x
      by += y
      bn++
    }
    const ix = Math.floor(((x + R) / (2 * R)) * B)
    const iy = Math.floor(((y + R) / (2 * R)) * B)
    if (ix >= 0 && ix < B && iy >= 0 && iy < B) ch[iy * B + ix]++
  }
  const wb = emptyWb()
  if (nc > WB.MIN_CAND) {
    wb.gray = [gx / nc, gy / nc]
    wb.bright = bn > 8 ? [bx / bn, by / bn] : [gx / nc, gy / nc]

    // 회색 가장자리
    const e = [0, 0, 0]
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x
        if (L[i] < WB.CAND_LO || L[i] > WB.CAND_HI) continue
        for (let c = 0; c < 3; c++) {
          const o = i * 3 + c
          const a = Math.min(rgb[o + 3], srcLimit) - Math.min(rgb[o - 3], srcLimit)
          const d = Math.min(rgb[o + w * 3], srcLimit) - Math.min(rgb[o - w * 3], srcLimit)
          e[c] += Math.abs(a) + Math.abs(d)
        }
      }
    const edgeOk = e[0] > 1e-6 && e[1] > 1e-6 && e[2] > 1e-6
    wb.edge = edgeOk ? [Math.log(e[0] / e[1]), Math.log(e[2] / e[1])] : [wb.gray[0], wb.gray[1]]

    // 무채색 무리: 고른 밀도 × 작은 치우침 선호
    const sm = boxBlur(ch, B, B, 1)
    let best = -1
    let px = 0
    let py = 0
    for (let iy = 0; iy < B; iy++)
      for (let ix = 0; ix < B; ix++) {
        const cx = ((ix + 0.5) / B) * 2 * R - R
        const cy = ((iy + 0.5) / B) * 2 * R - R
        const score = sm[iy * B + ix] * Math.exp(-(cx * cx + cy * cy) / (WB.PRIOR_RADIUS * WB.PRIOR_RADIUS))
        if (score > best) {
          best = score
          px = cx
          py = cy
        }
      }
    const rr = WB.CLUSTER_RADIUS * WB.CLUSTER_RADIUS
    let mass = 0
    let lSum = 0
    let lSq = 0
    for (let step = 0; step <= WB.MEAN_SHIFT_STEPS; step++) {
      let sx = 0
      let sy = 0
      mass = 0
      lSum = 0
      lSq = 0
      for (let i = 0; i < nc; i++) {
        const dx = candX[i] - px
        const dy = candY[i] - py
        if (dx * dx + dy * dy > rr) continue
        sx += candX[i]
        sy += candY[i]
        lSum += candL[i]
        lSq += candL[i] * candL[i]
        mass++
      }
      if (!mass) break
      if (step < WB.MEAN_SHIFT_STEPS) {
        px = sx / mass
        py = sy / mass
      }
    }
    let origin = 0
    for (let i = 0; i < nc; i++) if (candX[i] * candX[i] + candY[i] * candY[i] <= rr) origin++
    wb.cluster = [px, py]
    wb.clusterMass = mass / nc
    wb.originMass = origin / nc
    wb.clusterSpread = mass > 1 ? Math.sqrt(Math.max(0, lSq / mass - (lSum / mass) ** 2)) : 0

    const useCluster = wb.clusterMass >= WB.MASS_LO
    const cast: Chroma = useCluster ? [px, py] : [(wb.gray[0] + wb.edge[0]) / 2, (wb.gray[1] + wb.edge[1]) / 2]
    const mag = Math.hypot(cast[0], cast[1])
    wb.cast = cast
    wb.magnitude = mag
    wb.warmth = (wb.gray[0] - wb.gray[1]) / Math.SQRT2
    wb.warm = cast[0] - cast[1] > 0
    if (mag > 1e-4) {
      const proj = (c: Chroma): number => clamp((c[0] * cast[0] + c[1] * cast[1]) / (mag * mag), 0, 1)
      const agree = (proj(wb.gray) + proj(wb.edge)) / 2
      const massF = useCluster ? ramp([WB.MASS_LO, WB.MASS_HI], wb.clusterMass) : WB.NO_CLUSTER
      const spreadF = WB.SPREAD_FLOOR + (1 - WB.SPREAD_FLOOR) * ramp([WB.SPREAD_LO, WB.SPREAD_HI], wb.clusterSpread)
      const agreeF = WB.AGREE_FLOOR + (1 - WB.AGREE_FLOOR) * agree
      const away = ramp([WB.CLUSTER_RADIUS, WB.CLUSTER_RADIUS * 2], mag)
      const originF = 1 - WB.ORIGIN_PENALTY * away * clamp(wb.originMass / Math.max(wb.clusterMass, 1e-6), 0, 1)
      const magF = ramp([WB.DEADBAND, WB.DEADBAND * 2], mag) * (1 - ramp([WB.MAX_CAST * WB.MAX_CAST_SOFT, WB.MAX_CAST], mag))
      wb.confidence = clamp(massF * spreadF * agreeF * originF * magF, 0, 1)
      const s = solveWb(chromaToRgb(cast))
      wb.temp = s.temp
      wb.tint = s.tint
    }
    const sb = solveWb(chromaToRgb(wb.bright))
    wb.brightTemp = sb.temp
    wb.brightTint = sb.tint
  }

  // ── 색 · 장면 요소(치우침을 덜어 낸 색으로 가린다) ──
  const fix = wbGains(wb.temp * wb.confidence, wb.tint * wb.confidence)
  let satSum = 0
  let satW = 0
  const satHist = new Uint32Array(100)
  let satN = 0
  let hiSat = 0
  let hiN = 0
  let rgSum = 0
  let rgSq = 0
  let ybSum = 0
  let ybSq = 0
  let skin = 0
  let skinL = 0
  let sky = 0
  let green = 0
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const s = scale[i]
      const r0 = rgb[i * 3] * s
      const g0 = rgb[i * 3 + 1] * s
      const b0 = rgb[i * 3 + 2] * s
      const er = enc(r0)
      const eg = enc(g0)
      const eb = enc(b0)
      const mx = Math.max(er, eg, eb)
      const mn = Math.min(er, eg, eb)
      // 아주 어두운 곳의 채도는 뜻이 없다
      const wt = ramp(ANALYZE.SAT_FLOOR, mx)
      const sv = mx > 1e-6 ? (mx - mn) / mx : 0
      satSum += sv * wt
      satW += wt
      if (mx > ANALYZE.SAT_TOP_MIN) {
        satHist[Math.min(99, (sv * 100) | 0)]++
        satN++
      }
      if (L[i] >= pct.p50) {
        hiSat += sv
        hiN++
      }
      const rg = er - eg
      const yb = 0.5 * (er + eg) - eb
      rgSum += rg
      rgSq += rg * rg
      ybSum += yb
      ybSq += yb * yb
      const [hue, sat, val] = hueOf(enc(r0 * fix[0]), enc(g0 * fix[1]), enc(b0 * fix[2]))
      if (inRange(SCENE.SKIN_HUE, hue) && inRange(SCENE.SKIN_SAT, sat) && inRange(SCENE.SKIN_VAL, val)) {
        skin++
        skinL += L[i]
      }      else if (inRange(SCENE.SKY_HUE, hue) && sat >= SCENE.SKY_SAT && val >= SCENE.SKY_VAL && y < h * SCENE.SKY_TOP) sky++
      else if (inRange(SCENE.GREEN_HUE, hue) && sat >= SCENE.GREEN_SAT) green++
    }
  const saturation = satW > 0 ? satSum / satW : 0
  const satTop = satN > 16 ? histPct(satHist, satN, ANALYZE.SAT_TOP_Q) : saturation
  const paper = (1 - ramp(SCENE.PAPER_NARROW, pct.p90 - pct.p50)) * ramp(SCENE.PAPER_MID, pct.p50) * (1 - ramp(SCENE.PAPER_SAT, hiN ? hiSat / hiN : 1))
  const colorfulness =
    Math.sqrt(Math.max(0, rgSq / n - (rgSum / n) ** 2) + Math.max(0, ybSq / n - (ybSum / n) ** 2)) + ANALYZE.COLORFUL_MEAN * Math.hypot(rgSum / n, ybSum / n)

  // ── 주변 밝기 · 어두운 채널(엔진 guides.ts 와 같은 식) ──
  const long = Math.max(w, h)
  const logL = new Float32Array(n)
  const mnc = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    logL[i] = Math.log2(Math.max(lum[i], MODEL.LOG_EPS))
    mnc[i] = Math.min(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2])
  }
  const wide = selfGuide(logL, w, h, Math.max(2, Math.round(long * MODEL.WIDE_RADIUS)), MODEL.WIDE_EDGE_VAR)
  const air = estimateAir(rgb, n, minFilter(mnc, w, h, Math.max(1, Math.round(long * MODEL.AIR_RADIUS))))
  const airlight = luma(air[0], air[1], air[2])
  const dr = Math.round(long * MODEL.DARK_RADIUS)
  const darkCh = hazeMap(rgb, w, h, dr, Math.max(dr * 2, Math.round(long * MODEL.DARK_SMOOTH)), air)
  const dh = new Uint32Array(ANALYZE.HIST_BINS)
  for (let i = 0; i < n; i++) dh[Math.min(ANALYZE.HIST_BINS - 1, (darkCh[i] * ANALYZE.HIST_BINS) | 0)]++
  // 가장 맑은 곳에도 낀 안개
  const veil = histPct(dh, n, 0.05)

  // ── 노이즈(평평한 곳 잔차) ──
  const nh = new Uint32Array(256)
  let nn = 0
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      if (L[i] < ANALYZE.NOISE_BAND[0] || L[i] > ANALYZE.NOISE_BAND[1]) continue
      const d = Math.abs(L[i] - (L[i - 1] + L[i + 1] + L[i - w] + L[i + w]) / 4)
      nh[Math.min(255, Math.floor((d / ANALYZE.NOISE_SPAN) * 256))]++
      nn++
    }
  const noiseEst = nn > 32 ? histPct(nh, nn, ANALYZE.NOISE_Q) * ANALYZE.NOISE_SPAN : 0
  const iso = opts.meta?.iso && opts.meta.iso > 0 ? opts.meta.iso : null
  const isoLevel = iso ? ramp([Math.log2(SCENE.ISO[0]), Math.log2(SCENE.ISO[1])], Math.log2(iso)) : 0
  const noise = clamp(Math.max(isoLevel, ramp(SCENE.NOISE_EST, noiseEst) * SCENE.NOISE_EST_WEIGHT), 0, 1)

  // ── 장면 판정 ──
  const logMeanEv = sumLog / n - Math.log2(0.18)
  const shotEv = exposureEv(opts.meta)
  const sceneEv = shotEv === null ? null : shotEv + logMeanEv
  // 촬영값이 낮이라고 말할 때만 노출 실수로 본다
  const duskEvidence = sceneEv !== null ? 1 - ramp(SCENE.DUSK_EV, sceneEv) : SCENE.DUSK_UNKNOWN
  const brightFrac = bright / n
  const darkFrac = dark / n
  const dimFrac = dim / n
  const low = (r: readonly number[], x: number): number => 1 - ramp(r, x)
  const night = low(SCENE.NIGHT_MID, pct.p50) * ramp(SCENE.NIGHT_DARK, darkFrac) * ramp(SCENE.NIGHT_LIGHT, pct.p999)
  const scores: SceneScores = {
    night,
    lowKey: low(SCENE.LOWKEY_MID, pct.p50) * ramp(SCENE.LOWKEY_LIGHT, pct.p99) * low(SCENE.LOWKEY_BRIGHT, brightFrac),
    highKey: ramp(SCENE.HIGHKEY_MID, pct.p50) * ramp(SCENE.HIGHKEY_FLOOR, pct.p05) * low(SCENE.HIGHKEY_CLIP, srcClip / n),
    under: low(SCENE.UNDER_MID, pct.p50) * low(SCENE.UNDER_TOP, pct.p99),
    over: ramp(SCENE.OVER_MID, pct.p50) * ramp(SCENE.OVER_FLOOR, pct.p01),
    backlit:
      ramp(SCENE.BACKLIT_BRIGHT, brightFrac) * ramp(SCENE.BACKLIT_DARK, dimFrac) * (0.5 + 0.5 * ramp(SCENE.BACKLIT_CENTER, mean - centerMean)) * (1 - night),
    haze: ramp(SCENE.HAZE_VEIL, veil) * low(SCENE.HAZE_SPAN, span) * ramp(SCENE.HAZE_FLOOR, pct.p01),
    // 중간 밝기가 낮고 밝은 곳이 좁다 × 촬영값이 말하는 장면 밝기
    dusk: low(SCENE.DUSK_MID, pct.p50) * low(SCENE.DUSK_BRIGHT, brightFrac) * duskEvidence,
  }
  // 안개 낀 사진은 밝아도 하이키로 지키지 않는다
  scores.highKey *= 1 - scores.haze

  // ── 예측 모델 표본: 칸마다 한 화소(자리는 흩뜨려 무늬와 겹치지 않게) ──
  const step = Math.max(1, Math.ceil(Math.sqrt(n / Math.max(1, opts.sampleMax ?? ANALYZE.SAMPLE_MAX))))
  const samples = new Float32Array(Math.ceil(w / step) * Math.ceil(h / step) * SAMPLE_STRIDE)
  let sc = 0
  let seed = 0x9e3779b9
  for (let y0 = 0; y0 < h; y0 += step)
    for (let x0 = 0; x0 < w; x0 += step) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const x = Math.min(w - 1, x0 + ((seed >>> 8) % step))
      const y = Math.min(h - 1, y0 + ((seed >>> 20) % step))
      const i = y * w + x
      const o = sc * SAMPLE_STRIDE
      samples[o] = rgb[i * 3]
      samples[o + 1] = rgb[i * 3 + 1]
      samples[o + 2] = rgb[i * 3 + 2]
      samples[o + 3] = logL[i] - (wide.a[i] * logL[i] + wide.b[i])
      samples[o + 4] = darkCh[i]
      sc++
    }

  const p01Lin = Math.max(1e-4, Math.pow(Math.max(pct.p01, 0), 2.2))
  const p99Lin = Math.max(1e-4, Math.pow(Math.max(pct.p99, 0), 2.2))
  return {
    v: 1,
    empty: false,
    width: w,
    height: h,
    linearSource: linear,
    whiteLevel: white,
    iso,
    sceneEv,
    pct,
    mean,
    logMeanEv,
    clipHigh: clipHigh / n,
    clipLow: clipLow / n,
    srcClip: srcClip / n,
    span,
    rangeEv: Math.log2(p99Lin / p01Lin),
    brightFrac,
    darkFrac,
    centerMean,
    saturation,
    satTop,
    colorfulness,
    paper,
    wb,
    skin: skin / n,
    skinLuma: skin ? skinL / skin : 0,
    sky: sky / n,
    green: green / n,
    veil,
    airlight,
    noiseEst,
    noise,
    scores,
    flags: {
      night: scores.night >= SCENE.FLAG,
      backlit: scores.backlit >= SCENE.FLAG,
      highKey: scores.highKey >= SCENE.FLAG,
      lowKey: scores.lowKey >= SCENE.FLAG,
      hazy: scores.haze >= SCENE.FLAG,
    },
    samples: samples.subarray(0, sc * SAMPLE_STRIDE),
    sampleCount: sc,
    source: img,
  }
}

/** 규격 밖 값이 들어와도 죽지 않게 가린다 */
export function isStats(s: ImageStats | null | undefined): s is Stats {
  return !!s && s.v === 1 && s.samples instanceof Float32Array && typeof s.sampleCount === 'number' && typeof s.pct === 'object'
}
