// 예측 모델 — 「이 편집값이면 밝기가 이렇게 변한다」를 표본 화소로 어림한다. 엔진 셰이더의 대역.
// 엔진(engine/glsl/tone.ts · display.ts · main.ts, engine/guides.ts)과 같은 식 · 같은 순서를 밝기와 가장 큰 채널에만 적용한다.
// 숫자는 MODEL 한 곳 — engine/tuning.ts 에 같은 이름이 있으면 그 값을 읽어 쓴다(이름이 바뀌면 tests/auto 가 잡는다). 식이 바뀌면 여기 식도 같이 고친다.
//  1 화이트밸런스 · 노출   선형 RGB × wbGains(temp, tint) × 2^EV
//  2 주변 밝기            경계를 지키는 흐림(로그 밝기 guided filter). 선형 곱은 화소와의 차이를 바꾸지 않는다
//  3 디헤이즈             t = 1 − ω·dark(하늘처럼 대기광에 가까운 곳은 덜), J = (I − A(1 − t))/t × 2^(LIFT·dark). 음수는 대기광 쪽으로 섞기
//  4 하이라이트 · 섀도     주변 밝기(중간 회색 기준 스톱)로 정한 노출 2^hsDelta. sRGB 원본은 장면 값으로 옮겨 같은 식. 흰색에 닿은 곳은 덜 누른다
//  5 기본 톤              standard = baseCurve(기준 밝기, whiteLevel) 로 비율 유지, none = 무릎 위만 눌러 담기(softClip)
//     기준 밝기 = luma 와 가장 큰 채널의 평균
//  6 표시값(sRGB 감마)     대비 = 중간 회색 고정 S(기울기 2^(contrast/100 × CONTRAST_STOPS), 끝 기울기 1/s)
//                         화이트 v += w × WHITES_RANGE(음수는 WHITES_DOWN) × v², 블랙 v += b × BLACKS_RANGE × (1 − v)²
//  7 명료도 · 잔결 · 생동감 · 채도 · 곡선 · 효과는 평균 밝기를 바꾸지 않는다고 본다
import { baseCurve, clamp, linearToSrgb, LUMA_B, LUMA_G, LUMA_R } from '../core/color'
import { ANALYZE, TONE } from './constants'

export const MODEL = {
  SCENE_M: 0.578,
  SCENE_C: 1.3,
  NORM_MAX_MIX: 0.5,
  CLIP_KNEE: 0.6,
  NONE_WHITE: 4,
  HL_START: 0.3,
  HL_SOFT: 1.2,
  HL_DOWN: 0.62,
  HL_UP: 0.42,
  HL_TOP_START: 0.4,
  HL_TOP_KEEP: 0.5,
  SH_START: -0.2,
  SH_SOFT: 2.1,
  SH_UP: 2.5,
  SH_DOWN: 1.7,
  DEHAZE_OMEGA: 0.9,
  DEHAZE_SKY: 0.42,
  DEHAZE_T_MIN: 0.3,
  DEHAZE_LIFT: 0.35,
  HAZE_ADD: 0.62,
  PIVOT: 0.4614,
  CONTRAST_STOPS: 0.8,
  WHITES_RANGE: 0.22,
  WHITES_DOWN: 0.15,
  BLACKS_RANGE: 0.16,
  // 길잡이 판
  WIDE_RADIUS: 0.04,
  WIDE_EDGE_VAR: 0.2,
  DARK_RADIUS: 0,
  DARK_SMOOTH: 0.03,
  DARK_EPS: 0.0015,
  AIR_RADIUS: 0.016,
  AIR_TOP: 0.002,
  AIR_MIN: 0.12,
  LOG_EPS: 1 / 4096,
}

export type ModelConfig = typeof MODEL

// 엔진 tuning.ts 에 같은 이름의 수가 있으면 그 값을 따른다(엔진을 손봐도 모델이 따라가게). 파일이 없으면 위 값 그대로
const tuned = Object.values(import.meta.glob('../engine/tuning.ts', { eager: true }) as Record<string, Record<string, unknown>>)[0]
if (tuned) {
  const model = MODEL as Record<string, number>
  for (const key of Object.keys(model)) {
    const v = tuned[key]
    if (typeof v === 'number' && Number.isFinite(v)) model[key] = v
  }
}

/** 엔진 응답에 맞춰 모델 숫자를 바꾼다(통합 보정용). 바꾼 뒤에는 analyze 부터 다시 한다 */
export function configureModel(patch: Partial<ModelConfig>): void {
  Object.assign(MODEL, patch)
}

export const smoothstep = (a: number, b: number, x: number): number => {
  if (a === b) return x < a ? 0 : 1
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

/** 범위 [lo, hi] 로 smoothstep */
export const ramp = (r: readonly number[], x: number): number => smoothstep(r[0], r[1], x)

// sRGB 인코딩 표
const ENC_N = 4096
const ENC = new Float32Array(ENC_N + 1)
for (let i = 0; i <= ENC_N; i++) ENC[i] = linearToSrgb(i / ENC_N)
export const enc = (x: number): number => {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const f = x * ENC_N
  const i = f | 0
  return ENC[i] + (ENC[i + 1] - ENC[i]) * (f - i)
}

// sRGB 원본의 화면 값 ↔ 장면 값(엔진 sceneRaw · sceneRawInv)
const sceneRaw = (x: number): number => (x <= 0 ? 0 : 1 / (1 + Math.pow(MODEL.SCENE_M / x, MODEL.SCENE_C)))
const sceneRawInv = (y: number): number => {
  const v = y < 0 ? 0 : y > 0.99995 ? 0.99995 : y
  return v <= 0 ? 0 : MODEL.SCENE_M * Math.pow(v / (1 - v), 1 / MODEL.SCENE_C)
}

/** 무릎 아래는 그대로, [무릎, peak] 를 [무릎, 1] 로 */
export function softClip(x: number, peak: number): number {
  const k = MODEL.CLIP_KNEE
  if (peak <= 1 || x <= k) return x
  const s = (peak - k) / (1 - k)
  const t = Math.min((x - k) / (peak - k), 1)
  return k + ((1 - k) * (s * t)) / (1 + (s - 1) * t)
}

/** 주변 밝기(중간 회색 기준 스톱) → 더할 노출(스톱). hl · sh 는 −1..1, top = 주변이 흰색에 닿은 정도 0..1 */
export function hsDelta(L: number, hl: number, sh: number, top: number): number {
  let d = 0
  if (hl !== 0) {
    const r = Math.max(L - MODEL.HL_START, 0)
    d += (hl * (hl < 0 ? MODEL.HL_DOWN * (1 - MODEL.HL_TOP_KEEP * top) : MODEL.HL_UP) * r * r) / (r + MODEL.HL_SOFT)
  }
  if (sh !== 0) {
    const r = Math.max(MODEL.SH_START - L, 0)
    d += (sh * (sh > 0 ? MODEL.SH_UP : MODEL.SH_DOWN) * r * r) / (r * r + MODEL.SH_SOFT * MODEL.SH_SOFT)
  }
  return d
}

/** 중간 회색을 고정한 S 곡선. s = 중간 기울기 */
export function contrastCurve(x: number, s: number): number {
  const p = MODEL.PIVOT
  if (x < p) {
    const lo = x / p
    return (p * lo) / (s + (1 - s) * lo)
  }
  const hi = Math.min((1 - x) / (1 - p), 1)
  return 1 - ((1 - p) * hi) / (s + (1 - s) * hi)
}

export interface SimParams {
  ev: number
  highlights: number
  shadows: number
  dehaze: number
  contrast: number
  whites: number
  blacks: number
}

export const ZERO_SIM: SimParams = { ev: 0, highlights: 0, shadows: 0, dehaze: 0, contrast: 0, whites: 0, blacks: 0 }

export interface SimSource {
  /** [r, g, b, 주변 밝기와의 차이(log2), 어두운 채널(대기광 기준 0..1)] × count, 선형 */
  samples: Float32Array
  count: number
  linear: boolean
  white: number
  /** 대기광 밝기 */
  airlight: number
}

export const SAMPLE_STRIDE = 5
const MEASURE_BINS = 256
// 기본 톤 표(log2 축)
const TONE_N = 1024
const TONE_LO = -14

/** 표본에 편집값을 적용해 표시 밝기를 예측하고 잰다 */
export class Sim {
  readonly n: number
  private readonly src: SimSource
  private readonly y: Float32Array
  private readonly mx: Float32Array
  private readonly ratio: Float32Array
  private readonly srcClip: Uint8Array
  private readonly tone: Float32Array
  private readonly toneHi: number
  private readonly noneScale: number
  private readonly l0: Float32Array
  private readonly m0: Float32Array
  /** 예측한 표시 밝기 */
  readonly l: Float32Array
  /** 예측한 가장 큰 채널 표시값 */
  readonly m: Float32Array
  private readonly hist = new Uint32Array(MEASURE_BINS)
  private readonly histFree = new Uint32Array(MEASURE_BINS)
  private histOk = false
  private free = 0
  private gainMax = 1
  private gainVer = 0
  private preKey = ''
  private sceneOk = false
  private readonly py: Float32Array
  private readonly pm: Float32Array
  private readonly pg: Float32Array
  private readonly sy: Float32Array
  private readonly sm: Float32Array
  private readonly sl: Float32Array
  private readonly st: Float32Array

  constructor(src: SimSource) {
    this.src = src
    this.n = src.count
    const n = this.n
    this.y = new Float32Array(n)
    this.mx = new Float32Array(n)
    this.ratio = new Float32Array(n)
    this.srcClip = new Uint8Array(n)
    this.l0 = new Float32Array(n)
    this.m0 = new Float32Array(n)
    this.l = new Float32Array(n)
    this.m = new Float32Array(n)
    this.py = new Float32Array(n)
    this.pm = new Float32Array(n)
    this.pg = new Float32Array(n)
    this.sy = new Float32Array(n)
    this.sm = new Float32Array(n)
    this.sl = new Float32Array(n)
    this.st = new Float32Array(n)
    for (let i = 0; i < n; i++) this.ratio[i] = Math.pow(2, -src.samples[i * SAMPLE_STRIDE + 3])
    // standard: baseCurve(x, white), none 의 하이라이트 · 섀도 되돌리기: sceneRaw(x) / sceneRaw(NONE_WHITE)
    const top = src.linear ? Math.max(src.white, 1) : MODEL.NONE_WHITE
    this.noneScale = sceneRaw(MODEL.NONE_WHITE)
    this.toneHi = Math.log2(top) + 1
    this.tone = new Float32Array(TONE_N + 1)
    for (let i = 0; i <= TONE_N; i++) {
      const x = Math.pow(2, TONE_LO + ((this.toneHi - TONE_LO) * i) / TONE_N)
      this.tone[i] = src.linear ? baseCurve(x, top) : Math.min(1, sceneRaw(x) / this.noneScale)
    }
    this.setGains([1, 1, 1])
  }

  /** 화이트밸런스 배율 */
  setGains(g: readonly number[]): void {
    const s = this.src.samples
    const limit = (this.src.linear ? this.src.white : 1) * ANALYZE.SRC_CLIP
    let free = 0
    for (let i = 0; i < this.n; i++) {
      const o = i * SAMPLE_STRIDE
      const top = Math.max(s[o], s[o + 1], s[o + 2])
      const r = s[o] * g[0]
      const gg = s[o + 1] * g[1]
      const b = s[o + 2] * g[2]
      this.y[i] = LUMA_R * r + LUMA_G * gg + LUMA_B * b
      this.mx[i] = Math.max(r, gg, b)
      this.srcClip[i] = top >= limit ? 1 : 0
      if (top < limit) free++
    }
    this.free = free
    this.gainMax = Math.max(g[0], g[1], g[2])
    this.gainVer++
  }

  // 장면 값 → 표시 값(표)
  private toneLin(x: number): number {
    if (x <= 0) return 0
    const u = ((Math.log2(x) - TONE_LO) / (this.toneHi - TONE_LO)) * TONE_N
    if (u <= 0) return (x * this.tone[0]) / Math.pow(2, TONE_LO)
    if (u >= TONE_N) return this.tone[TONE_N]
    const i = u | 0
    return this.tone[i] + (this.tone[i + 1] - this.tone[i]) * (u - i)
  }

  // 노출 · 디헤이즈 · 눌러 담기까지(하이라이트 · 섀도 앞). 같은 값이면 다시 계산하지 않는다
  private prepare(ev: number, dehaze: number): void {
    const key = `${ev}|${dehaze}|${this.gainVer}`
    if (key === this.preKey) return
    this.preKey = key
    this.sceneOk = false
    const s = this.src.samples
    const M = MODEL
    const gain = Math.pow(2, ev)
    const peak = (this.src.linear ? this.src.white : 1) * this.gainMax * gain
    const dz = dehaze / 100
    const ya = Math.max(this.src.airlight, 1e-3) * gain
    const mixN = M.NORM_MAX_MIX
    const clip = !this.src.linear && peak > 1
    for (let i = 0; i < this.n; i++) {
      let y = this.y[i] * gain
      let m = this.mx[i] * gain
      let yg = y * this.ratio[i]
      if (dz !== 0) {
        let dark = s[i * SAMPLE_STRIDE + 4]
        if (dz > 0) {
          dark *= 1 - M.DEHAZE_SKY * smoothstep(0.7, 1, dark)
          const t = Math.max(1 - dz * M.DEHAZE_OMEGA * dark, M.DEHAZE_T_MIN)
          const lift = Math.pow(2, dz * M.DEHAZE_LIFT * dark)
          const veil = ya * (1 - t)
          y = (Math.max(y - veil, 0) / t) * lift
          m = (Math.max(m - veil, 0) / t) * lift
          yg = (Math.max(yg - veil, M.LOG_EPS * t) / t) * lift
        } else {
          const k = -dz * M.HAZE_ADD * (0.35 + 0.65 * dark)
          y += (ya - y) * k
          m += (ya - m) * k
          yg += (ya - yg) * k
        }
      }
      if (clip) {
        const n = y + (m - y) * mixN
        if (n > M.CLIP_KNEE) {
          const f = softClip(n, peak) / n
          y *= f
          m *= f
        }
        yg = softClip(yg, peak)
      }
      this.py[i] = y
      this.pm[i] = m
      this.pg[i] = yg
    }
  }

  // 하이라이트 · 섀도가 보는 장면 값(sRGB 원본은 화면 값 → 장면 값)과 주변 밝기 스톱
  private prepareScene(): void {
    if (this.sceneOk) return
    this.sceneOk = true
    const M = MODEL
    const mixN = M.NORM_MAX_MIX
    const linear = this.src.linear
    const white = linear ? Math.max(this.src.white, 1) : M.NONE_WHITE
    for (let i = 0; i < this.n; i++) {
      let y = this.py[i]
      let m = this.pm[i]
      let scene = this.pg[i]
      if (!linear) {
        const n = y + (m - y) * mixN
        if (n > 1e-7) {
          const f = sceneRawInv(Math.min(n, 1) * this.noneScale) / n
          y *= f
          m *= f
        }
        scene = sceneRawInv(clamp(scene, 0, 1) * this.noneScale)
      }
      scene = Math.max(scene, M.LOG_EPS)
      this.sy[i] = y
      this.sm[i] = m
      this.sl[i] = Math.log2(scene / 0.18)
      this.st[i] = smoothstep(white * M.HL_TOP_START, white, scene)
    }
  }

  /** 노출 · 디헤이즈 · 하이라이트 · 섀도 · 기본 톤까지 */
  linearStage(p: SimParams): void {
    this.prepare(p.ev, p.dehaze)
    const hl = p.highlights / 100
    const sh = p.shadows / 100
    const mixN = MODEL.NORM_MAX_MIX
    const linear = this.src.linear
    if (hl === 0 && sh === 0) {
      for (let i = 0; i < this.n; i++) {
        const y = this.py[i]
        const m = this.pm[i]
        if (linear) {
          const n = y + (m - y) * mixN
          const f = n > 1e-7 ? this.toneLin(n) / n : 0
          this.l0[i] = enc(y * f)
          this.m0[i] = enc(m * f)
        } else {
          this.l0[i] = enc(y)
          this.m0[i] = enc(m)
        }
      }
    } else {
      this.prepareScene()
      for (let i = 0; i < this.n; i++) {
        const f = Math.pow(2, hsDelta(this.sl[i], hl, sh, this.st[i]))
        const y = this.sy[i] * f
        const m = this.sm[i] * f
        const n = y + (m - y) * mixN
        const g = n > 1e-7 ? this.toneLin(n) / n : 0
        this.l0[i] = enc(y * g)
        this.m0[i] = enc(m * g)
      }
    }
    this.histOk = false
  }

  /** 대비 · 화이트 · 블랙 */
  displayStage(p: SimParams): void {
    const s = Math.pow(2, (p.contrast / 100) * MODEL.CONTRAST_STOPS)
    const w = (p.whites / 100) * (p.whites > 0 ? MODEL.WHITES_RANGE : MODEL.WHITES_DOWN)
    const b = (p.blacks / 100) * MODEL.BLACKS_RANGE
    const f = (v: number): number => {
      let x = s !== 1 ? contrastCurve(v, s) : v
      if (w !== 0) x += w * x * x
      if (b !== 0) x += b * (1 - x) * (1 - x)
      return x < 0 ? 0 : x > 1 ? 1 : x
    }
    for (let i = 0; i < this.n; i++) {
      this.l[i] = f(this.l0[i])
      this.m[i] = f(this.m0[i])
    }
    this.histOk = false
  }

  run(p: SimParams): this {
    this.linearStage(p)
    this.displayStage(p)
    return this
  }

  private ensureHist(): void {
    if (this.histOk) return
    this.hist.fill(0)
    this.histFree.fill(0)
    for (let i = 0; i < this.n; i++) {
      const k = Math.min(MEASURE_BINS - 1, (this.l[i] * MEASURE_BINS) | 0)
      this.hist[k]++
      if (!this.srcClip[i]) this.histFree[k]++
    }
    this.histOk = true
  }

  /** 분위수(0..1) */
  pct(q: number): number {
    this.ensureHist()
    return histPct(this.hist, this.n, q)
  }

  mean(): number {
    let s = 0
    for (let i = 0; i < this.n; i++) s += this.l[i]
    return this.n ? s / this.n : 0
  }

  /** 중간 밝기 = 중앙값과 평균을 섞은 값. 원본에서 넘친 화소는 빼고 잰다(넘친 곳은 밝기 정보가 없다) */
  mid(): number {
    if (this.free < this.n * TONE.FREE_MIN) return TONE.MID_MEDIAN_WEIGHT * this.pct(0.5) + (1 - TONE.MID_MEDIAN_WEIGHT) * this.mean()
    this.ensureHist()
    let s = 0
    for (let i = 0; i < this.n; i++) if (!this.srcClip[i]) s += this.l[i]
    return TONE.MID_MEDIAN_WEIGHT * histPct(this.histFree, this.free, 0.5) + ((1 - TONE.MID_MEDIAN_WEIGHT) * s) / this.free
  }

  span(): number {
    return this.pct(0.95) - this.pct(0.05)
  }

  /** 원본에서 이미 넘친 화소를 뺀, 넘침 직전 화소 비율 */
  hot(): number {
    if (!this.free) return 0
    let c = 0
    for (let i = 0; i < this.n; i++) if (!this.srcClip[i] && this.m[i] >= TONE.HOT_LEVEL) c++
    return c / this.free
  }

  above(level: number): number {
    let c = 0
    for (let i = 0; i < this.n; i++) if (this.l[i] >= level) c++
    return this.n ? c / this.n : 0
  }

  below(level: number): number {
    let c = 0
    for (let i = 0; i < this.n; i++) if (this.l[i] <= level) c++
    return this.n ? c / this.n : 0
  }
}

/** 히스토그램(0..1 을 고르게 나눈 칸)에서 분위수 */
export function histPct(hist: Uint32Array, total: number, q: number): number {
  const bins = hist.length
  if (total <= 0) return 0
  const want = clamp(q, 0, 1) * total
  let acc = 0
  for (let i = 0; i < bins; i++) {
    const c = hist[i]
    if (acc + c >= want && c > 0) return (i + (want - acc) / c) / bins
    acc += c
  }
  return 1
}

/** 단조 증가 함수 f 가 0 이 되는 x(양 끝 밖이면 끝값) */
export function bisect(f: (x: number) => number, lo: number, hi: number, steps: number = TONE.BISECT_STEPS): number {
  let a = lo
  let b = hi
  if (f(a) >= 0) return a
  if (f(b) <= 0) return b
  for (let i = 0; i < steps; i++) {
    const m = (a + b) / 2
    if (f(m) < 0) a = m
    else b = m
  }
  return (a + b) / 2
}
