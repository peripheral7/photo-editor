// 색 수학 한 곳 — 엔진(GLSL 조각 포함) · 자동조정 · 디코더 · 화면이 같은 식을 쓴다.
import type { CurvePoint, CurveSet } from './types'

export const LUMA_R = 0.2126
export const LUMA_G = 0.7152
export const LUMA_B = 0.0722

export const luma = (r: number, g: number, b: number): number => LUMA_R * r + LUMA_G * g + LUMA_B * b

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

export function linearToSrgb(c: number): number {
  const x = c < 0 ? 0 : c > 1 ? 1 : c
  return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055
}

export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x)
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

// ───────── 화이트밸런스 ─────────

const REF_KELVIN = 6504
const REF_MIRED = 1e6 / REF_KELVIN
const MIRED_PER_UNIT = 2 // temp 한 칸 = 미레드 2 (0 근처)
const WARM_LIMIT = 110 // 따뜻한 쪽은 천천히 닿는 한계(미레드)
const DUV_PER_UNIT = 0.0003 // tint 한 칸
const MIN_KELVIN = 1667
const MAX_KELVIN = 25000

/**
 * temp(-100..100) → 「가정한 광원」의 미레드 이동량.
 * temp > 0 이면 광원을 더 푸르게(K 높게) 가정 → 그림이 따뜻해진다. 음수 쪽은 선형(텅스텐까지), 양수 쪽은 완만히 수렴.
 */
export function tempToMiredShift(temp: number): number {
  if (temp <= 0) return -temp * MIRED_PER_UNIT
  return -WARM_LIMIT * (1 - Math.exp((-temp * MIRED_PER_UNIT) / WARM_LIMIT))
}

export function miredShiftToTemp(shift: number): number {
  if (shift >= 0) return -shift / MIRED_PER_UNIT
  const r = Math.min(-shift / WARM_LIMIT, 0.9999)
  return (-Math.log(1 - r) * WARM_LIMIT) / MIRED_PER_UNIT
}

/** 촬영 색온도 K 와 temp 로 화면에 보일 색온도(K) */
export function kelvinForTemp(asShotKelvin: number, temp: number): number {
  const m = 1e6 / asShotKelvin + tempToMiredShift(temp)
  return clamp(1e6 / Math.max(m, 1), 1500, 50000)
}

/** 촬영 색온도에서 목표 색온도로 가는 temp 값(범위 밖이면 잘림) */
export function tempForKelvin(asShotKelvin: number, targetKelvin: number): number {
  return clamp(miredShiftToTemp(1e6 / targetKelvin - 1e6 / asShotKelvin), -100, 100)
}

// 흑체 궤적 xy (Kim 근사, 1667K..25000K)
function planckXy(kelvin: number): [number, number] {
  const T = clamp(kelvin, MIN_KELVIN, MAX_KELVIN)
  const x =
    T <= 4000
      ? -0.2661239e9 / (T * T * T) - 0.2343589e6 / (T * T) + 0.8776956e3 / T + 0.17991
      : -3.0258469e9 / (T * T * T) + 2.1070379e6 / (T * T) + 0.2226347e3 / T + 0.24039
  const x2 = x * x
  const x3 = x2 * x
  const y =
    T <= 2222
      ? -1.1063814 * x3 - 1.3481102 * x2 + 2.18555832 * x - 0.20219683
      : T <= 4000
        ? -0.9549476 * x3 - 1.37418593 * x2 + 2.09137015 * x - 0.16748867
        : 3.081758 * x3 - 5.8733867 * x2 + 3.75112997 * x - 0.37001483
  return [x, y]
}

const xyToUv = (x: number, y: number): [number, number] => {
  const d = -2 * x + 12 * y + 3
  return [(4 * x) / d, (6 * y) / d]
}

const uvToXy = (u: number, v: number): [number, number] => {
  const d = 2 * u - 8 * v + 4
  return [(3 * u) / d, (2 * v) / d]
}

// 광원 흰색을 선형 sRGB 로(Y=1)
function illuminantRgb(mired: number, duv: number): [number, number, number] {
  const kelvin = 1e6 / clamp(mired, 1e6 / MAX_KELVIN, 1e6 / MIN_KELVIN)
  const [x0, y0] = planckXy(kelvin)
  const [u0, v0] = xyToUv(x0, y0)
  // 궤적의 법선(초록 쪽이 +)
  const [xa, ya] = planckXy(kelvin * 1.01)
  const [ua, va] = xyToUv(xa, ya)
  let tu = ua - u0
  let tv = va - v0
  const tl = Math.hypot(tu, tv) || 1
  tu /= tl
  tv /= tl
  let nu = -tv
  let nv = tu
  if (nv < 0) {
    nu = -nu
    nv = -nv
  }
  const [x, y] = uvToXy(u0 + nu * duv, v0 + nv * duv)
  const X = x / y
  const Z = (1 - x - y) / y
  const r = 3.2404542 * X - 1.5371385 - 0.4985314 * Z
  const g = -0.969266 * X + 1.8760108 + 0.041556 * Z
  const b = 0.0556434 * X - 0.2040259 + 1.0572252 * Z
  return [Math.max(r, 1e-3), Math.max(g, 1e-3), Math.max(b, 1e-3)]
}

const REF_WHITE = illuminantRgb(REF_MIRED, 0)

/**
 * temp · tint(-100..100) → 선형 sRGB 에 곱할 r g b 배율. (0,0) 이면 정확히 [1,1,1].
 * 밝기(luma)가 유지되게 맞춘다. tint > 0 = 자홍 쪽.
 */
export function wbGains(temp: number, tint: number): [number, number, number] {
  if (temp === 0 && tint === 0) return [1, 1, 1]
  const w = illuminantRgb(REF_MIRED + tempToMiredShift(temp), tint * DUV_PER_UNIT)
  const r = REF_WHITE[0] / w[0]
  const g = REF_WHITE[1] / w[1]
  const b = REF_WHITE[2] / w[2]
  const n = 1 / luma(r, g, b)
  return [r * n, g * n, b * n]
}

/** 무채색이어야 할 선형 RGB 를 받아, 그 색을 회색으로 만드는 temp · tint */
export function solveWb(rgb: [number, number, number]): { temp: number; tint: number } {
  const lr = Math.log(Math.max(rgb[0], 1e-6))
  const lg = Math.log(Math.max(rgb[1], 1e-6))
  const lb = Math.log(Math.max(rgb[2], 1e-6))
  const cost = (t: number, n: number): number => {
    const g = wbGains(t, n)
    const r = lr + Math.log(g[0])
    const gg = lg + Math.log(g[1])
    const b = lb + Math.log(g[2])
    const m = (r + gg + b) / 3
    return (r - m) ** 2 + (gg - m) ** 2 + (b - m) ** 2
  }
  let bt = 0
  let bn = 0
  let best = cost(0, 0)
  // 성긴 격자로 골짜기를 찾고 좁혀 간다
  for (let t = -100; t <= 100; t += 5)
    for (let n = -100; n <= 100; n += 5) {
      const c = cost(t, n)
      if (c < best) {
        best = c
        bt = t
        bn = n
      }
    }
  for (let step = 2.5; step >= 0.2; step /= 2) {
    let moved = true
    while (moved) {
      moved = false
      for (const dt of [-step, 0, step])
        for (const dn of [-step, 0, step]) {
          if (dt === 0 && dn === 0) continue
          const t = clamp(bt + dt, -100, 100)
          const n = clamp(bn + dn, -100, 100)
          const c = cost(t, n)
          if (c < best - 1e-12) {
            best = c
            bt = t
            bn = n
            moved = true
          }
        }
    }
  }
  return { temp: Math.round(bt), tint: Math.round(bn) }
}

// ───────── 기본 톤(RAW 표준) ─────────

/** 대비(로그 기울기): 발끝 쪽 기울기 = 이 값, 중간 회색에서 약 1.3 — 카메라 표준 JPEG 근처 */
export const BASE_C = 1.6
export const BASE_M = 0.4644 // f(0.18) = 0.18 이 되게 맞춘 값(BASE_C 를 바꾸면 같이)

const baseRaw = (x: number): number => (x <= 0 ? 0 : 1 / (1 + Math.pow(BASE_M / x, BASE_C)))

/**
 * RAW 표준 기본 톤: 선형 장면값 → 선형 화면값(0..1). 중간 회색(0.18)은 거의 그대로, 어두운 곳은 발끝으로 눌러 대비를 주고 밝은 곳은 어깨로 눌러 담는다.
 * white = 원본이 담는 가장 밝은 값(DecodedImage.whiteLevel) → 화면 1.
 */
export function baseCurve(x: number, white: number): number {
  return Math.min(1, baseRaw(x) / baseRaw(Math.max(white, 1)))
}

/** 같은 식의 GLSL. float baseCurve(float x, float white) */
export const BASE_CURVE_GLSL = /* glsl */ `
float baseRaw(float x) {
  return x <= 0.0 ? 0.0 : 1.0 / (1.0 + pow(${BASE_M.toFixed(4)} / x, ${BASE_C.toFixed(4)}));
}
float baseCurve(float x, float white) {
  return min(1.0, baseRaw(x) / baseRaw(max(white, 1.0)));
}
`

// ───────── 곡선 ─────────

/** 단조 3차(Fritsch–Carlson)로 점 사이를 이어 n 칸 표를 만든다. 입력 · 출력 0..1 */
export function curveLut(points: CurvePoint[], n = 256): Float32Array {
  const out = new Float32Array(n)
  const pts = points
    .map((p) => [clamp(p[0], 0, 1), clamp(p[1], 0, 1)] as CurvePoint)
    .sort((a, b) => a[0] - b[0])
    .filter((p, i, a) => i === 0 || p[0] - a[i - 1][0] > 1e-5)
  if (pts.length === 0) {
    for (let i = 0; i < n; i++) out[i] = i / (n - 1)
    return out
  }
  if (pts.length === 1) {
    out.fill(pts[0][1])
    return out
  }
  const k = pts.length
  const dx: number[] = []
  const slope: number[] = []
  for (let i = 0; i < k - 1; i++) {
    dx.push(pts[i + 1][0] - pts[i][0])
    slope.push((pts[i + 1][1] - pts[i][1]) / dx[i])
  }
  const m: number[] = new Array(k)
  m[0] = slope[0]
  m[k - 1] = slope[k - 2]
  for (let i = 1; i < k - 1; i++) m[i] = slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2
  for (let i = 0; i < k - 1; i++) {
    if (slope[i] === 0) {
      m[i] = 0
      m[i + 1] = 0
      continue
    }
    const a = m[i] / slope[i]
    const b = m[i + 1] / slope[i]
    const s = a * a + b * b
    if (s > 9) {
      const t = 3 / Math.sqrt(s)
      m[i] = t * a * slope[i]
      m[i + 1] = t * b * slope[i]
    }
  }
  let seg = 0
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1)
    if (x <= pts[0][0]) {
      out[i] = pts[0][1]
      continue
    }
    if (x >= pts[k - 1][0]) {
      out[i] = pts[k - 1][1]
      continue
    }
    while (seg < k - 2 && x > pts[seg + 1][0]) seg++
    const h = dx[seg]
    const t = (x - pts[seg][0]) / h
    const t2 = t * t
    const t3 = t2 * t
    const y =
      (2 * t3 - 3 * t2 + 1) * pts[seg][1] +
      (t3 - 2 * t2 + t) * h * m[seg] +
      (-2 * t3 + 3 * t2) * pts[seg + 1][1] +
      (t3 - t2) * h * m[seg + 1]
    out[i] = clamp(y, 0, 1)
  }
  return out
}

export function isIdentityCurve(points: CurvePoint[]): boolean {
  return points.length === 2 && points[0][0] === 0 && points[0][1] === 0 && points[1][0] === 1 && points[1][1] === 1
}

export function isIdentityCurveSet(c: CurveSet): boolean {
  return isIdentityCurve(c.rgb) && isIdentityCurve(c.r) && isIdentityCurve(c.g) && isIdentityCurve(c.b)
}

const sampleLut = (lut: Float32Array, x: number): number => {
  const f = clamp(x, 0, 1) * (lut.length - 1)
  const i = Math.floor(f)
  const j = Math.min(i + 1, lut.length - 1)
  return lut[i] + (lut[j] - lut[i]) * (f - i)
}

/**
 * 곡선 묶음들을 차례로 합쳐 채널별 표 하나로. 결과 길이 n*3 (r 표, g 표, b 표 순).
 * 한 묶음 안에서는 rgb 곡선 뒤에 채널 곡선. 곡선은 sRGB 감마(화면) 값에 적용한다.
 */
export function buildCurveLut(sets: CurveSet[], n = 1024): Float32Array {
  const out = new Float32Array(n * 3)
  for (let ch = 0; ch < 3; ch++) for (let i = 0; i < n; i++) out[ch * n + i] = i / (n - 1)
  for (const set of sets) {
    if (isIdentityCurveSet(set)) continue
    const master = curveLut(set.rgb, 1024)
    const chans = [curveLut(set.r, 1024), curveLut(set.g, 1024), curveLut(set.b, 1024)]
    for (let ch = 0; ch < 3; ch++) {
      for (let i = 0; i < n; i++) {
        const v = out[ch * n + i]
        out[ch * n + i] = sampleLut(chans[ch], sampleLut(master, v))
      }
    }
  }
  return out
}

// ───────── HSL(화면 표시용) ─────────

/** h 0..360, s · l 0..1 → sRGB 0..1 */
export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const hp = (((h % 360) + 360) % 360) / 60
  const x = c * (1 - Math.abs((hp % 2) - 1))
  const [r, g, b] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x]
  const m = l - c / 2
  return [r + m, g + m, b + m]
}

/** sRGB 0..1 → h 0..360, s · l 0..1 */
export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  const l = (mx + mn) / 2
  const d = mx - mn
  if (d < 1e-9) return [0, 0, l]
  const s = d / (1 - Math.abs(2 * l - 1) || 1e-9)
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  h *= 60
  if (h < 0) h += 360
  return [h, clamp(s, 0, 1), l]
}
