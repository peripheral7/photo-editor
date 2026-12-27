// 자동 반듯하게 · 기준선 풀이 — 선분을 찾아 세로 무리는 수직, 가로 무리는 수평이 되는 (기울임, 수직 원근, 수평 원근)을 푼다.
// 순수 TS, DOM 없음. 좌표는 방향 잡은 그림 0..1, 행렬은 core/geometry 의 것만 쓴다(원근 먼저, 그다음 기울임).
//   const s = estimateUpright({ width, height, data, channels })   // 긴 변 640 안팎 작은 그림
//   const s = solveGuides(guides, { width, height })               // 사용자가 그은 선
//   const g = uprightAmount(s, 'auto')                             // 실제로 거는 값(기울기 위주)
// 화면에서 넣을 그림: 지금 편집값에서 기울임 · 원근을 0, 틀을 전체로 둔 것으로 renderer.renderThumb(p, UPRIGHT_TUNE.EDGE)
//   → { width, height, data, channels: 4 }(sRGB 8비트, 방향 잡은 그림). 푼 값은 cropSession.setTilt 로 건다.
import { orientedToPlane } from '../core/geometry'
import type { Tilt } from '../core/geometry'

export interface GuideLine {
  x0: number
  y0: number
  x1: number
  y1: number
  kind: 'v' | 'h'
}

/** 풀이에 쓴 선 하나(방향 잡은 그림 0..1). weight = 믿는 정도(자동은 길이, 기준선은 1) */
export interface UprightLine extends GuideLine {
  weight: number
}

export interface UprightSolve {
  ok: boolean
  reason?: 'few-lines' | 'one-sided' | 'no-gain'
  /** 다 폈을 때의 값(도) */
  straighten: number
  vertical: number
  horizontal: number
  /** 쓴 선분 수 */
  lines: { v: number; h: number }
  /** 풀이에 쓴 선 · 그림 크기. uprightAmount 가 약한 원근에서 기울임을 다시 풀 때 쓴다(없으면 다 편 기울임을 그대로) */
  used?: { width: number; height: number; lines: UprightLine[] }
}

export const UPRIGHT = { AUTO_PERSP_SHARE: 0.15, AUTO_PERSP_MAX: 3, GUIDE_PERSP_SHARE: 0.35, PERSP_LIMIT: 30, STRAIGHTEN_LIMIT: 45 }

/** 선 찾기 · 풀이 기준 */
export const UPRIGHT_TUNE = {
  /** 선을 찾는 그림의 긴 변(넘으면 줄인다) */
  EDGE: 640,
  /** 밝기 폭(1% ~ 99%)이 이보다 좁으면 이 폭까지 편다 · 펴는 배수 한계 */
  RANGE: 200,
  MAX_GAIN: 4,
  /** 흐림(화소) */
  BLUR: 1.2,
  /** 기울기 세기 바닥(0..255 밝기 / 화소) */
  GRAD_MIN: 3.2,
  /** 기울기 세기 바닥 = 가운데값의 이 배수 이상(노이즈 많은 사진) */
  GRAD_NOISE: 2.6,
  /** 선에 넣는 화소: 씨앗 세기의 이 몫 이상 */
  CORE: 0.35,
  /** 같은 선으로 묶는 방향 차(도) */
  ALIGN: 22.5,
  /** 선분 길이 바닥 = 짧은 변의 몫 */
  MIN_LENGTH: 0.045,
  /** 선분 띠의 폭 한계(화소) · 띠를 채운 몫 바닥 */
  MAX_WIDTH: 7,
  MIN_DENSITY: 0.55,
  /** 가장자리 선(창틀 · 테두리): 두 끝이 같은 변에서 이 몫(그 방향 크기) 안이면 뺀다 */
  BORDER: 0.05,
  /** 세로 · 가로 무리로 치는 각(도) */
  V_BAND: 25,
  H_BAND: 15,
  /** 무리마다 쓰는 선 수 한계(긴 것부터) */
  MAX_LINES: 90,
  /** 쓸 선 수 바닥(세로 + 가로) */
  MIN_LINES: 6,
  /** 무리 하나를 믿는 바닥: 선 수 · 길이 합(짧은 변의 배수) */
  GROUP_LINES: 3,
  GROUP_LENGTH: 0.35,
  /** 한 무리만으로 풀 때의 길이 합 바닥(짧은 변의 배수) */
  ALONE_LENGTH: 1,
  /** 원근을 푸는 바닥: 선 가운데들이 퍼진 폭(무게의 가운데 70%, 그림 크기의 몫) */
  SPREAD: 0.25,
  /** 한쪽에 몰림: 모든 선이 가로 · 세로 모두 이 몫 안에 있으면 */
  ONE_SIDED: 0.3,
  /** 튀는 선 줄이기(Cauchy) 눈금(도) · 가로선 무게 */
  CAUCHY: 1.5,
  H_WEIGHT: 3,
  /** 약한 원근에서 기울임을 다시 풀 때: 이 각(도)부터는 벗어난 만큼만 센다(가운데값 쪽으로) */
  RELEVEL_SOFT: 0.5,
  /** 값이 커지지 않게 누르는 힘 */
  REGULAR: 1e-4,
  /** 푼 자리에서 이 각(도) 안에 든 선의 몫이 이보다 작으면 실패 */
  INLIER_DEG: 2,
  MIN_INLIER: 0.4,
  /** 세로선만으로 풀 때(가로선이 뒷받침하지 않을 때)는 더 많이 맞아야 한다 · 맞는 선 수 바닥 */
  ALONE_INLIER: 0.6,
  MIN_INLIER_LINES: 3,
  /** 나란한 두 선을 한 선으로 보는 간격(짧은 변의 몫) */
  TWIN_GAP: 0.02,
  /** 다 편 원근이 한계의 이 몫에 닿으면 선이 한 방향으로 모이지 않은 것 */
  PERSP_EDGE: 0.9,
  /** 원근이 한계의 이 몫을 넘으면 큰 보정으로 본다 */
  BIG_PERSP: 0.5,
  /** 가로선은 물러나는 선(옆에서 본 건물)이 섞인다 — 이 몫 이상이 한 값에 맞아야 쓴다 */
  H_INLIER: 0.6,
  /** 한 무리만으로 푼 기울임이 이 각(도)을 넘으면 믿지 않는다 */
  ALONE_TILT: 8,
  /** 값이 움직였는데 비용이 이만큼도 안 줄면 실패 */
  MIN_GAIN: 0.08,
  /** 이 각(도)보다 작게 움직였으면 이미 반듯한 사진 */
  STILL: 0.3,
  /** 기준선: 같은 무리 두 선이 이만큼(그림 크기의 몫) 떨어져야 그쪽 원근을 푼다. 가까운 가로선 둘은 수평 맞추기로만 쓴다 */
  GUIDE_APART_V: 0.04,
  GUIDE_APART_H: 0.2,
}

const T = UPRIGHT_TUNE
const DEG = 180 / Math.PI
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
/** 선의 각을 ±90도로 접는다 */
const fold = (a: number): number => {
  const r = (((a + Math.PI / 2) % Math.PI) + Math.PI) % Math.PI
  return r - Math.PI / 2
}

// ───────── 선 찾기 ─────────

export interface UprightImage {
  width: number
  height: number
  data: Float32Array | Uint8ClampedArray
  channels: 1 | 3 | 4
}

/** 밝기 0..255(화면 감마). Float32 는 선형 0..1 로 본다 */
function toGray(img: UprightImage): { g: Float32Array; w: number; h: number } {
  const { width: w0, height: h0, data, channels: ch } = img
  const linear = data instanceof Float32Array
  const k = Math.max(1, Math.max(w0, h0) / T.EDGE)
  const w = Math.max(1, Math.round(w0 / k))
  const h = Math.max(1, Math.round(h0 / k))
  const sum = new Float32Array(w * h)
  const cnt = new Float32Array(w * h)
  // 줄일 때는 칸 평균
  const xs = new Int32Array(w0)
  for (let x = 0; x < w0; x++) xs[x] = Math.min(w - 1, Math.floor((x * w) / w0))
  for (let y = 0; y < h0; y++) {
    const row = Math.min(h - 1, Math.floor((y * h) / h0)) * w
    let i = y * w0 * ch
    for (let x = 0; x < w0; x++, i += ch) {
      let l = ch === 1 ? data[i] : 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
      if (linear) l = l > 0 ? (l < 1 ? Math.sqrt(l) * 255 : 255) : 0
      sum[row + xs[x]] += l
      cnt[row + xs[x]]++
    }
  }
  for (let i = 0; i < sum.length; i++) if (cnt[i] > 0) sum[i] /= cnt[i]
  // 어두운 · 뿌연 그림은 밝기 폭을 펴서 본다(편집값에 덜 흔들리게)
  const hist = new Int32Array(256)
  for (let i = 0; i < sum.length; i++) hist[clamp(Math.round(sum[i]), 0, 255)]++
  const at = (share: number): number => {
    let acc = 0
    for (let b = 0; b < 256; b++) {
      acc += hist[b]
      if (acc >= sum.length * share) return b
    }
    return 255
  }
  const lo = at(0.01)
  const gain = clamp(T.RANGE / Math.max(1, at(0.99) - lo), 1, T.MAX_GAIN)
  if (gain > 1) for (let i = 0; i < sum.length; i++) sum[i] = (sum[i] - lo) * gain
  return { g: sum, w, h }
}

function blur(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const r = Math.max(1, Math.ceil(sigma * 2.5))
  const k = new Float32Array(2 * r + 1)
  let ks = 0
  for (let i = -r; i <= r; i++) ks += k[i + r] = Math.exp((-i * i) / (2 * sigma * sigma))
  for (let i = 0; i < k.length; i++) k[i] /= ks
  const tmp = new Float32Array(w * h)
  const out = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const o = y * w
    for (let x = 0; x < w; x++) {
      let s = 0
      for (let i = -r; i <= r; i++) s += k[i + r] * src[o + clamp(x + i, 0, w - 1)]
      tmp[o + x] = s
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0
      for (let i = -r; i <= r; i++) s += k[i + r] * tmp[clamp(y + i, 0, h - 1) * w + x]
      out[y * w + x] = s
    }
  }
  return out
}

/** 찾은 선분(방향 잡은 그림 0..1). length = 찾는 그림의 화소 길이 */
export interface UprightSegment {
  x0: number
  y0: number
  x1: number
  y1: number
  length: number
}

/** 기울기 방향이 같은 화소를 묶어 곧은 띠만 선분으로 남긴다. 가장자리 선은 뺀다 */
export function detectSegments(img: UprightImage): { segments: UprightSegment[]; width: number; height: number } {
  const { g: raw, w, h } = toGray(img)
  if (w < 16 || h < 16) return { segments: [], width: w, height: h }
  const g = blur(raw, w, h, T.BLUR)
  const n = w * h
  const mag = new Float32Array(n)
  const ang = new Float32Array(n)
  let top = 0
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      const gx = (g[i + 1] - g[i - 1]) * 0.5
      const gy = (g[i + w] - g[i - w]) * 0.5
      const m = Math.sqrt(gx * gx + gy * gy)
      mag[i] = m
      ang[i] = Math.atan2(gy, gx)
      if (m > top) top = m
    }
  }
  if (top <= 0) return { segments: [], width: w, height: h }
  // 세기 가운데값(노이즈 바닥)
  const BINS = 1024
  const hist = new Int32Array(BINS)
  const binOf = (m: number): number => Math.min(BINS - 1, Math.floor((m / top) * (BINS - 1)))
  for (let i = 0; i < n; i++) hist[binOf(mag[i])]++
  let acc = 0
  let med = 0
  for (let b = 0; b < BINS; b++) {
    acc += hist[b]
    if (acc >= n / 2) {
      med = ((b + 0.5) / (BINS - 1)) * top
      break
    }
  }
  const floor = Math.max(T.GRAD_MIN, med * T.GRAD_NOISE)
  // 센 화소부터 씨앗
  const start = new Int32Array(BINS + 1)
  for (let b = BINS - 1; b >= 0; b--) start[b] = start[b + 1] + hist[b]
  const order = new Int32Array(n)
  const fill = start.slice(1)
  for (let i = 0; i < n; i++) order[fill[binOf(mag[i])]++] = i
  const used = new Uint8Array(n)
  const stack = new Int32Array(n)
  const tol = T.ALIGN / DEG
  const minLen = Math.max(8, T.MIN_LENGTH * Math.min(w, h))
  const bx0 = Math.max(3, T.BORDER * w)
  const by0 = Math.max(3, T.BORDER * h)
  const segments: UprightSegment[] = []
  for (let oi = 0; oi < n; oi++) {
    const seed = order[oi]
    if (mag[seed] < floor) break
    if (used[seed]) continue
    // 묶기. 씨앗보다 많이 약한 화소(선의 옆자락)는 차지만 해 두고 선에는 넣지 않는다
    let count = 0
    let end = 0
    stack[end++] = seed
    used[seed] = 1
    const strong = mag[seed] * T.CORE
    let sx = Math.cos(ang[seed])
    let sy = Math.sin(ang[seed])
    let ra = ang[seed]
    for (let k = 0; k < end; k++) {
      const p = stack[k]
      const core = used[p] === 1
      const px = p % w
      const py = (p - px) / w
      for (let dy = -1; dy <= 1; dy++) {
        const yy = py + dy
        if (yy < 1 || yy >= h - 1) continue
        for (let dx = -1; dx <= 1; dx++) {
          const xx = px + dx
          if (xx < 1 || xx >= w - 1) continue
          const q = yy * w + xx
          if (used[q] || mag[q] < floor) continue
          let d = ang[q] - ra
          if (d > Math.PI) d -= 2 * Math.PI
          else if (d < -Math.PI) d += 2 * Math.PI
          if (d > tol || d < -tol) continue
          if (core && mag[q] >= strong) {
            used[q] = 1
            sx += Math.cos(ang[q])
            sy += Math.sin(ang[q])
            ra = Math.atan2(sy, sx)
          } else if (mag[q] < mag[p]) used[q] = 2
          else continue
          stack[end++] = q
        }
      }
    }
    // 선에 든 화소만 앞으로 모은다
    for (let k = 0; k < end; k++) if (used[stack[k]] === 1) stack[count++] = stack[k]
    if (count < minLen) continue
    // 곧은 띠 맞추기(세기 무게)
    let sw = 0
    let cx = 0
    let cy = 0
    for (let k = 0; k < count; k++) {
      const p = stack[k]
      const m = mag[p]
      const px = p % w
      sw += m
      cx += m * px
      cy += m * ((p - px) / w)
    }
    cx /= sw
    cy /= sw
    let sxx = 0
    let syy = 0
    let sxy = 0
    for (let k = 0; k < count; k++) {
      const p = stack[k]
      const m = mag[p]
      const px = p % w
      const dx = px - cx
      const dy = (p - px) / w - cy
      sxx += m * dx * dx
      syy += m * dy * dy
      sxy += m * dx * dy
    }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy)
    const c = Math.cos(th)
    const s = Math.sin(th)
    // 선 방향이 기울기와 직각이어야 한다
    if (Math.abs(fold(th - ra - Math.PI / 2)) > tol) continue
    let t0 = Infinity
    let t1 = -Infinity
    let n0 = Infinity
    let n1 = -Infinity
    for (let k = 0; k < count; k++) {
      const p = stack[k]
      const px = p % w
      const dx = px - cx
      const dy = (p - px) / w - cy
      const t = dx * c + dy * s
      const m = dy * c - dx * s
      if (t < t0) t0 = t
      if (t > t1) t1 = t
      if (m < n0) n0 = m
      if (m > n1) n1 = m
    }
    const length = t1 - t0
    const width = n1 - n0 + 1
    if (length < minLen || width > T.MAX_WIDTH || length < width * 3) continue
    if (count / ((length + 1) * width) < T.MIN_DENSITY) continue
    const ax = cx + t0 * c
    const ay = cy + t0 * s
    const bx = cx + t1 * c
    const by = cy + t1 * s
    // 가장자리 선
    if ((ax < bx0 && bx < bx0) || (ax > w - 1 - bx0 && bx > w - 1 - bx0) || (ay < by0 && by < by0) || (ay > h - 1 - by0 && by > h - 1 - by0)) continue
    segments.push({ x0: (ax + 0.5) / w, y0: (ay + 0.5) / h, x1: (bx + 0.5) / w, y1: (by + 0.5) / h, length })
  }
  return { segments, width: w, height: h }
}

// ───────── 풀이 ─────────

type Lines = UprightLine[]

/** 선마다 수직(세로선) · 수평(가로선)에서 벗어난 각(라디안). 기울임 0 으로 잰 값 — 기울임 s 는 세로선에서 빼고 가로선에 더하면 된다 */
function leans(lines: Lines, W: number, H: number, vertical: number, horizontal: number, out: Float64Array): void {
  const tilt: Tilt = { straighten: 0, vertical, horizontal }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    const p = orientedToPlane(W, H, tilt, { x: l.x0, y: l.y0 })
    const q = orientedToPlane(W, H, tilt, { x: l.x1, y: l.y1 })
    const dx = (q.x - p.x) * W
    const dy = (q.y - p.y) * H
    out[i] = l.kind === 'v' ? Math.atan2(dx, dy) : Math.atan2(dy, dx)
  }
}

interface Loss {
  /** 눈금(라디안). 0 이면 제곱 */
  scale: number
  hWeight: number
}

function lossAt(lines: Lines, base: Float64Array, s: number, loss: Loss): number {
  let c = 0
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    const v = l.kind === 'v'
    const e = fold(v ? base[i] - s : base[i] + s)
    const w = v ? l.weight : l.weight * loss.hWeight
    c += loss.scale > 0 ? w * Math.log1p((e / loss.scale) * (e / loss.scale)) : w * e * e * DEG * DEG
  }
  return c
}

/** 원근을 묶어 둔 채 기울임만 푼다(도). 손실이 볼록해서(무게 붙은 가운데값에 가깝다) 좌우로 갈라져 기운 세로선에도 한 값이 나온다 */
function relevel(lines: Lines, W: number, H: number, vertical: number, horizontal: number, around = 0): number {
  if (!lines.length) return around
  const base = new Float64Array(lines.length)
  leans(lines, W, H, vertical, horizontal, base)
  const d = T.RELEVEL_SOFT / DEG
  const f = (deg: number): number => {
    const s = deg / DEG
    let c = 0
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]
      const v = l.kind === 'v'
      const e = fold(v ? base[i] - s : base[i] + s) / d
      c += (v ? l.weight : l.weight * T.H_WEIGHT) * (Math.sqrt(1 + e * e) - 1)
    }
    return c
  }
  let lo = -UPRIGHT.STRAIGHTEN_LIMIT
  let hi = UPRIGHT.STRAIGHTEN_LIMIT
  for (let i = 0; i < 60 && hi - lo > 1e-3; i++) {
    const a = lo + (hi - lo) / 3
    const b = hi - (hi - lo) / 3
    if (f(a) < f(b)) hi = b
    else lo = a
  }
  return (lo + hi) / 2
}

function nelderMead(f: (x: number[]) => number, x0: number[], step: number[], maxIter: number): { x: number[]; f: number } {
  const n = x0.length
  const pts: { x: number[]; f: number }[] = [{ x: x0.slice(), f: f(x0) }]
  for (let i = 0; i < n; i++) {
    const x = x0.slice()
    x[i] += step[i]
    pts.push({ x, f: f(x) })
  }
  const mix = (a: number[], b: number[], t: number): number[] => a.map((v, i) => v + (b[i] - v) * t)
  for (let it = 0; it < maxIter; it++) {
    pts.sort((a, b) => a.f - b.f)
    const lo = pts[0]
    const hi = pts[n]
    let size = 0
    for (let i = 1; i <= n; i++) for (let j = 0; j < n; j++) size = Math.max(size, Math.abs(pts[i].x[j] - lo.x[j]))
    if (size < 0.004) break
    const cen = new Array<number>(n).fill(0)
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) cen[j] += pts[i].x[j] / n
    const xr = mix(cen, hi.x, -1)
    const fr = f(xr)
    if (fr < lo.f) {
      const xe = mix(cen, hi.x, -2)
      const fe = f(xe)
      pts[n] = fe < fr ? { x: xe, f: fe } : { x: xr, f: fr }
    } else if (fr < pts[n - 1].f) {
      pts[n] = { x: xr, f: fr }
    } else {
      const xc = mix(cen, fr < hi.f ? xr : hi.x, 0.5)
      const fc = f(xc)
      if (fc < Math.min(fr, hi.f)) pts[n] = { x: xc, f: fc }
      else for (let i = 1; i <= n; i++) pts[i] = { x: mix(lo.x, pts[i].x, 0.5), f: 0 }, (pts[i].f = f(pts[i].x))
    }
  }
  pts.sort((a, b) => a.f - b.f)
  return pts[0]
}

interface Fit {
  straighten: number
  vertical: number
  horizontal: number
  cost: number
  cost0: number
}

/** (기울임, 수직, 수평)을 푼다. 풀지 않는 원근은 0 으로 둔다 */
function fit(lines: Lines, W: number, H: number, free: { v: boolean; h: boolean }, loss: Loss, regular: number, from?: [number, number, number]): Fit {
  const base = new Float64Array(lines.length)
  let wsum = 0
  for (const l of lines) wsum += l.kind === 'v' ? l.weight : l.weight * loss.hWeight
  const P = UPRIGHT.PERSP_LIMIT
  const S = UPRIGHT.STRAIGHTEN_LIMIT
  const reg = (regular * wsum) / 900
  const over = (v: number, lim: number): number => (Math.abs(v) > lim ? (Math.abs(v) - lim) * (Math.abs(v) - lim) * wsum : 0)
  const cost = (s: number, v: number, h: number): number => {
    leans(lines, W, H, clamp(v, -P, P), clamp(h, -P, P), base)
    return lossAt(lines, base, s / DEG, loss) + reg * (s * s + v * v + h * h) + over(v, P) + over(h, P) + over(s, S)
  }
  const dims: ('s' | 'v' | 'h')[] = ['s']
  if (free.v) dims.push('v')
  if (free.h) dims.push('h')
  const un = (x: number[]): [number, number, number] => [x[0], free.v ? x[1] : 0, free.h ? x[dims.length - 1] : 0]
  const f = (x: number[]): number => cost(...un(x))
  const cost0 = cost(0, 0, 0)
  // 성긴 격자에서 좋은 자리 몇 곳 → 거기서 내려간다
  const sGrid = [-12, -8, -4, 0, 4, 8, 12]
  const vGrid = free.v ? [-24, -16, -8, 0, 8, 16, 24] : [0]
  const hGrid = free.h ? [-10, 0, 10] : [0]
  const seeds: { x: number[]; f: number }[] = []
  for (const h of hGrid)
    for (const v of vGrid) {
      // 원근을 정하면 기울임은 한 번 잰 값으로 훑는다
      leans(lines, W, H, v, h, base)
      let bs = 0
      let bc = Infinity
      for (const s of sGrid) {
        const c = lossAt(lines, base, s / DEG, loss) + reg * (s * s + v * v + h * h)
        if (c < bc) {
          bc = c
          bs = s
        }
      }
      const x = [bs]
      if (free.v) x.push(v)
      if (free.h) x.push(h)
      seeds.push({ x, f: bc })
    }
  seeds.sort((a, b) => a.f - b.f)
  seeds.length = Math.min(seeds.length, 4)
  if (from) seeds.unshift({ x: dims.map((d) => from[d === 's' ? 0 : d === 'v' ? 1 : 2]), f: 0 })
  let best: { x: number[]; f: number } = { x: dims.map(() => 0), f: cost0 }
  for (const sd of seeds) {
    const r = nelderMead(f, sd.x, dims.map((d) => (d === 's' ? 2 : 4)), 220)
    if (r.f < best.f) best = r
  }
  const [s, v, h] = un(best.x)
  return { straighten: s, vertical: clamp(v, -P, P), horizontal: clamp(h, -P, P), cost: best.f, cost0 }
}

/** 기울임 · 수직 원근을 묶어 둔 채 가로선으로 수평 원근만 본다(풀 수 없으면 0) */
function fitHorizontal(hs: Lines, W: number, H: number, at: Fit, free: boolean, loss: Loss): Fit {
  if (!free) return { ...at, horizontal: 0 }
  const base = new Float64Array(hs.length)
  const P = UPRIGHT.PERSP_LIMIT
  const f = (h: number): number => {
    leans(hs, W, H, at.vertical, h, base)
    return lossAt(hs, base, at.straighten / DEG, loss)
  }
  let best = 0
  let bc = f(0)
  for (let h = -P; h <= P; h += 2) {
    const c = f(h)
    if (c < bc) {
      bc = c
      best = h
    }
  }
  for (let step = 1; step > 0.02; step /= 2)
    for (const h of [best - step, best + step]) {
      if (Math.abs(h) > P) continue
      const c = f(h)
      if (c < bc) {
        bc = c
        best = h
      }
    }
  return { ...at, horizontal: best }
}

const NONE = (reason: UprightSolve['reason'], lines: { v: number; h: number }): UprightSolve => ({ ok: false, reason, straighten: 0, vertical: 0, horizontal: 0, lines })

/** 무게의 가운데 70% 가 차지하는 폭(튀는 선 몇 개에 안 흔들린다) */
function spread(vals: number[], weights: number[]): number {
  const idx = vals.map((_, i) => i).sort((a, b) => vals[a] - vals[b])
  let sw = 0
  for (const w of weights) sw += w
  if (sw <= 0) return 0
  let acc = 0
  let lo = vals[idx[0]]
  let hi = lo
  let gotLo = false
  for (const i of idx) {
    acc += weights[i]
    if (!gotLo && acc >= sw * 0.15) {
      lo = vals[i]
      gotLo = true
    }
    if (acc >= sw * 0.85) {
      hi = vals[i]
      break
    }
  }
  return hi - lo
}

/** 작은 그림(방향 잡은 그림 그대로, 긴 변 640 안팎, 선형 또는 sRGB 밝기)에서 선분을 찾아 푼다 */
export function estimateUpright(img: { width: number; height: number; data: Float32Array | Uint8ClampedArray; channels: 1 | 3 | 4 }): UprightSolve {
  const { segments, width: W, height: H } = detectSegments(img)
  const short = Math.min(W, H)
  const vs: Lines = []
  const hs: Lines = []
  for (const sg of segments) {
    const a = Math.atan2((sg.y1 - sg.y0) * H, (sg.x1 - sg.x0) * W)
    const fromH = Math.abs(fold(a)) * DEG
    const line = { x0: sg.x0, y0: sg.y0, x1: sg.x1, y1: sg.y1, weight: sg.length / short }
    if (90 - fromH < T.V_BAND) vs.push({ ...line, kind: 'v' })
    else if (fromH < T.H_BAND) hs.push({ ...line, kind: 'h' })
  }
  const longest = (a: UprightLine, b: UprightLine): number => b.weight - a.weight
  vs.sort(longest)
  hs.sort(longest)
  vs.length = Math.min(vs.length, T.MAX_LINES)
  hs.length = Math.min(hs.length, T.MAX_LINES)
  const count = { v: vs.length, h: hs.length }
  if (vs.length + hs.length < T.MIN_LINES) return NONE('few-lines', count)
  const total = (ls: Lines): number => ls.reduce((a, l) => a + l.weight, 0)
  const midX = (l: UprightLine): number => (l.x0 + l.x1) / 2
  const midY = (l: UprightLine): number => (l.y0 + l.y1) / 2
  const wOf = (l: UprightLine): number => l.weight
  const vGroup = vs.length >= T.GROUP_LINES && total(vs) >= T.GROUP_LENGTH
  const hGroup = hs.length >= T.GROUP_LINES && total(hs) >= T.GROUP_LENGTH
  if (!vGroup && !hGroup) return NONE('few-lines', count)
  // 원근은 선들이 퍼져 있어야 풀린다(세로선은 좌우로, 가로선은 위아래로)
  const vWide = vGroup && spread(vs.map(midX), vs.map(wOf)) >= T.SPREAD
  const hWide = hGroup && spread(hs.map(midY), hs.map(wOf)) >= T.SPREAD
  const loss: Loss = { scale: T.CAUCHY / DEG, hWeight: T.H_WEIGHT }
  // 같은 물체의 양쪽 가장자리 · 한 줄에 놓인 토막은 한 선으로 센다
  const twin = (l: UprightLine, seen: Lines): boolean => {
    const mx = ((l.x0 + l.x1) / 2) * W
    const my = ((l.y0 + l.y1) / 2) * H
    for (const o of seen) {
      const dx = (o.x1 - o.x0) * W
      const dy = (o.y1 - o.y0) * H
      const len = Math.hypot(dx, dy) || 1
      const rx = mx - ((o.x0 + o.x1) / 2) * W
      const ry = my - ((o.y0 + o.y1) / 2) * H
      if (Math.abs(rx * dy - ry * dx) / len < T.TWIN_GAP * short) return true
    }
    return false
  }
  // 마지막 inliers 가 센 맞는 선 수(겹친 선은 하나)
  let hits = 0
  /** 푼 자리에서 맞아떨어지는 선의 몫(무게) */
  const inliers = (ls: Lines, r: Tilt): number => {
    const base = new Float64Array(ls.length)
    leans(ls, W, H, r.vertical ?? 0, r.horizontal ?? 0, base)
    let inW = 0
    let sumW = 0
    hits = 0
    const seen: Lines = []
    for (let i = 0; i < ls.length; i++) {
      const e = Math.abs(fold(ls[i].kind === 'v' ? base[i] - r.straighten / DEG : base[i] + r.straighten / DEG)) * DEG
      sumW += ls[i].weight
      if (e < T.INLIER_DEG) {
        inW += ls[i].weight
        if (!twin(ls[i], seen)) {
          seen.push(ls[i])
          hits++
        }
      }
    }
    return sumW > 0 ? inW / sumW : 0
  }
  // 한계에 붙은 원근 = 흩어진 선을 억지로 맞춘 것
  const edgy = (r: Fit): boolean => Math.max(Math.abs(r.vertical), Math.abs(r.horizontal)) >= UPRIGHT.PERSP_LIMIT * T.PERSP_EDGE
  const moved = (r: Fit): boolean => Math.abs(r.straighten) > T.STILL || Math.abs(r.vertical) > T.STILL * 3 || Math.abs(r.horizontal) > T.STILL * 3
  /** 값이 움직였는데 비용이 거의 안 줄었으면 버린다(null) */
  const done = (r: Fit, all: Lines): UprightSolve | null => {
    const used = { v: all.filter((l) => l.kind === 'v').length, h: all.filter((l) => l.kind === 'h').length }
    if (moved(r) && r.cost > r.cost0 * (1 - T.MIN_GAIN)) return null
    return { ok: true, straighten: r.straighten, vertical: r.vertical, horizontal: r.horizontal, lines: used, used: { width: W, height: H, lines: all } }
  }
  // 좌우로 퍼진 세로선이 기울임 · 수직 원근을 정한다. 세로선끼리 안 맞으면(내려다본 길 따위) 가로선만 본다
  const a = vWide ? fit(vs, W, H, { v: true, h: false }, loss, T.REGULAR) : null
  const vIn = a ? inliers(vs, a) : 0
  const vHits = hits
  if (a && vIn >= T.MIN_INLIER && vHits >= T.MIN_INLIER_LINES && !edgy(a)) {
    // 가로선은 그 자리에서 한 값(수평 원근)에 맞을 때만 더한다(물러나는 선은 뺀다)
    const b = hGroup ? fitHorizontal(hs, W, H, a, hWide, loss) : null
    if (b && inliers(hs, b) >= T.H_INLIER && hits >= T.GROUP_LINES) {
      const all = [...vs, ...hs]
      const f = fit(all, W, H, { v: true, h: hWide }, loss, T.REGULAR, [b.straighten, b.vertical, b.horizontal])
      // 크게 움직이는 답은 세로선이 넉넉히 맞을 때만
      const big = Math.abs(f.straighten) > T.ALONE_TILT || Math.max(Math.abs(f.vertical), Math.abs(f.horizontal)) > UPRIGHT.PERSP_LIMIT * T.BIG_PERSP
      const r = edgy(f) || (big && (vIn < T.ALONE_INLIER || vHits < T.MIN_INLIER_LINES * 2)) ? null : done(f, all)
      if (r) return r
    } else if (total(vs) >= T.ALONE_LENGTH) {
      // 세로선뿐: 더 많이 맞고 기울임이 작을 때만
      const big = Math.max(Math.abs(a.vertical), Math.abs(a.horizontal)) > UPRIGHT.PERSP_LIMIT * T.BIG_PERSP
      const r = vIn >= T.ALONE_INLIER && Math.abs(a.straighten) <= T.ALONE_TILT && (!big || vHits >= T.MIN_INLIER_LINES * 2) ? done(a, vs) : null
      if (r) return r
    } else if (!hGroup) return NONE('few-lines', count)
  }
  // 한쪽에 몰린 세로선은 원근 때문에 기운 것과 가릴 수 없다 → 가로선만으로 기울임만
  if (!hGroup || total(hs) < T.ALONE_LENGTH) return NONE(a ? 'no-gain' : vGroup ? 'one-sided' : 'few-lines', count)
  const ends = (pick: (l: UprightLine) => [number, number]): number => {
    let lo = Infinity
    let hi = -Infinity
    for (const l of hs) {
      const [p, q] = pick(l)
      lo = Math.min(lo, p, q)
      hi = Math.max(hi, p, q)
    }
    return hi - lo
  }
  if (ends((l) => [l.x0, l.x1]) < T.ONE_SIDED && ends((l) => [l.y0, l.y1]) < T.ONE_SIDED) return NONE('one-sided', count)
  const r = fit(hs, W, H, { v: false, h: false }, loss, T.REGULAR)
  if (inliers(hs, r) < T.H_INLIER || hits < T.MIN_INLIER_LINES || Math.abs(r.straighten) > T.ALONE_TILT) return NONE('no-gain', { v: 0, h: hs.length })
  return done(r, hs) ?? NONE('no-gain', { v: 0, h: hs.length })
}

/** 사용자가 그은 기준선으로 푼다(세로 · 가로 합쳐 2개 이상) */
export function solveGuides(guides: GuideLine[], size: { width: number; height: number }): UprightSolve {
  const W = size.width
  const H = size.height
  const lines: Lines = guides
    .filter((g) => Math.hypot((g.x1 - g.x0) * W, (g.y1 - g.y0) * H) > 1e-6 * Math.max(W, H))
    .map((g) => ({ x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1, kind: g.kind, weight: 1 }))
  const vs = lines.filter((l) => l.kind === 'v')
  const hs = lines.filter((l) => l.kind === 'h')
  const count = { v: vs.length, h: hs.length }
  if (lines.length < 2 || !(W > 0) || !(H > 0)) return NONE('few-lines', count)
  // 같은 무리 두 선이 떨어져 있어야 그쪽 원근이 풀린다
  const apart = (ls: Lines, mid: (l: UprightLine) => number, min: number): boolean => {
    if (ls.length < 2) return false
    const m = ls.map(mid)
    return Math.max(...m) - Math.min(...m) >= min
  }
  const free = { v: apart(vs, (l) => (l.x0 + l.x1) / 2, T.GUIDE_APART_V), h: apart(hs, (l) => (l.y0 + l.y1) / 2, T.GUIDE_APART_H) }
  const r = fit(lines, W, H, free, { scale: 0, hWeight: 1 }, 0)
  return { ok: true, straighten: r.straighten, vertical: r.vertical, horizontal: r.horizontal, lines: count, used: { width: W, height: H, lines } }
}

/** 푼 값 → 실제로 거는 값. mode 'auto' = 기울기 위주(사용자 지정) */
export function uprightAmount(s: UprightSolve, mode: 'level' | 'auto' | 'guides', strength?: number): { straighten: number; vertical: number; horizontal: number } {
  if (!s.ok) return { straighten: 0, vertical: 0, horizontal: 0 }
  const S = UPRIGHT.STRAIGHTEN_LIMIT
  let share = 0
  let cap = UPRIGHT.PERSP_LIMIT
  if (mode === 'auto') {
    share = strength ?? UPRIGHT.AUTO_PERSP_SHARE
    cap = UPRIGHT.AUTO_PERSP_MAX
  } else if (mode === 'guides') share = strength ?? UPRIGHT.GUIDE_PERSP_SHARE
  share = clamp(Number.isFinite(share) ? share : 0, 0, 1)
  const vertical = clamp(s.vertical * share, -cap, cap)
  const horizontal = clamp(s.horizontal * share, -cap, cap)
  // 다 편 값 그대로면 다시 풀 것이 없다
  if (vertical === s.vertical && horizontal === s.horizontal) return { straighten: clamp(s.straighten, -S, S), vertical, horizontal }
  const u = s.used
  if (!u || !u.lines.length) return { straighten: clamp(s.straighten, -S, S), vertical, horizontal }
  // 약한 원근에서는 가로선이 수평이 되는 쪽으로(세로선은 덜 믿는다)
  const straighten = relevel(u.lines, u.width, u.height, vertical, horizontal, s.straighten)
  return { straighten: clamp(straighten, -S, S), vertical, horizontal }
}
