// 자르기 · 돌리기 · 뒤집기 · 원근 좌표 한 곳. 좌표계 뜻은 types.ts 의 CropRect · LocalMask 주석.
//   원본 uv ─(뒤집기 → 90도 돌리기)→ 방향 잡은 그림 o(0..1) ─(원근 → 기울임 → 자르기)→ 결과 uv(0..1)
//   결과 평면 = 원근 · 기울임을 건 뒤의 평면. 틀(CropRect)이 사는 곳이고 그림 한가운데는 늘 (0.5, 0.5).
//   결과 → 그림 방향으로는 B · Rx(vertical) · Ry(horizontal) · Rz(straighten) · A(가운데 고정 평행이동 포함).
import type { CropRect, Geometry, LocalMask } from './types'

export interface Size {
  width: number
  height: number
}

export interface Pt {
  x: number
  y: number
}

/** 가상 초점 = 긴 변의 몫. 원근 각도가 얼마나 세게 먹는지 정한다 */
export const PERSP_FOCAL = 0.8
/** 원근 각도 한계(도). 슬라이더는 ±30, 90도 돌리기 뒤 값이 조금 넘을 수 있어 여유를 둔다(더 가면 그림 귀가 눈 뒤로 넘어간다) */
export const PERSP_MAX = 34
/** 자르기 화면에 보여 줄 범위의 한계: 그림 가운데에서 그림 크기의 이 배수까지(센 원근에서 귀가 아주 멀리 간다) */
export const VIEW_REACH = 1.5

/** 기울임 · 원근 값(Geometry 를 그대로 넘겨도 된다). 없는 값은 0 */
export interface Tilt {
  straighten: number
  vertical?: number
  horizontal?: number
}

const rad = (deg: number): number => (deg * Math.PI) / 180
const deg = (r: number): number => (r * 180) / Math.PI
const num = (v: number | undefined): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const persp = (v: number | undefined): number => Math.min(PERSP_MAX, Math.max(-PERSP_MAX, num(v)))
const asTilt = (t: Tilt | number): Tilt => (typeof t === 'number' ? { straighten: t } : t)

/** 원근이 걸려 있는가 */
export function hasPerspective(t: Tilt): boolean {
  return num(t.vertical) !== 0 || num(t.horizontal) !== 0
}

// ───────── 사영 변환(결과 평면 ↔ 방향 잡은 그림) ─────────

type M9 = number[] // 행 우선 3×3

const mul9 = (a: M9, b: M9): M9 => {
  const r = new Array<number>(9)
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]
  return r
}

const inv9 = (m: M9): M9 => {
  const [a, b, c, d, e, f, g, h, i] = m
  const A = e * i - f * h
  const B = c * h - b * i
  const C = b * f - c * e
  const det = a * A + d * B + g * C
  return [A, B, C, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map((v) => v / det)
}

/** Rx(a) · Ry(b), 행 우선. a = 수직 원근, b = 수평 원근(라디안) */
const tiltRotation = (a: number, b: number): M9 => {
  const ca = Math.cos(a)
  const sa = Math.sin(a)
  const cb = Math.cos(b)
  const sb = Math.sin(b)
  return [cb, 0, sb, sa * sb, ca, -sa * cb, -ca * sb, sa, ca * cb]
}

interface Proj {
  /** 결과 평면(0..1) → 방향 잡은 그림(0..1) */
  fwd: M9
  /** 방향 잡은 그림 → 결과 평면. 그림 한가운데에서 z = 1 */
  inv: M9
}

let memo: { W: number; H: number; s: number; v: number; h: number; proj: Proj } | null = null

function projection(W: number, H: number, tilt: Tilt): Proj {
  const s = num(tilt.straighten)
  const v = persp(tilt.vertical)
  const h = persp(tilt.horizontal)
  if (memo && memo.W === W && memo.H === H && memo.s === s && memo.v === v && memo.h === h) return memo.proj
  const f = PERSP_FOCAL * Math.max(W, H)
  const c = Math.cos(rad(s))
  const sn = Math.sin(rad(s))
  const R = tiltRotation(rad(v), rad(h))
  const z = R[8]
  // 평면 q(화소, 가운데 0) → 그림 p(화소, 가운데 0). r = Rz q, d = R (r, 0) + (0, 0, f / R22), p = f d.xy / d.z
  // 평면의 가운데가 그림 가운데로 가게 옮겨 둔 꼴이다(평행이동은 선의 방향을 바꾸지 않는다)
  const G: M9 = [
    z * (R[0] * c - R[1] * sn),
    z * (R[0] * sn + R[1] * c),
    0,
    z * (R[3] * c - R[4] * sn),
    z * (R[3] * sn + R[4] * c),
    0,
    (z * (R[6] * c - R[7] * sn)) / f,
    (z * (R[6] * sn + R[7] * c)) / f,
    1,
  ]
  const A: M9 = [W, 0, -W / 2, 0, H, -H / 2, 0, 0, 1]
  const B: M9 = [1 / W, 0, 0.5, 0, 1 / H, 0.5, 0, 0, 1]
  const fwd = mul9(B, mul9(G, A))
  let inv = inv9(fwd)
  const k = inv[6] * 0.5 + inv[7] * 0.5 + inv[8]
  inv = inv.map((x) => x / k)
  const proj = { fwd, inv }
  memo = { W, H, s, v, h, proj }
  return proj
}

/** 눈 뒤(z ≤ 0)로 넘어간 점은 아주 먼 점으로 보낸다 */
const Z_MIN = 1e-6

const applyH = (m: M9, x: number, y: number): { x: number; y: number; z: number } => {
  const z = m[6] * x + m[7] * y + m[8]
  const d = z > Z_MIN ? z : Z_MIN
  return { x: (m[0] * x + m[1] * y + m[2]) / d, y: (m[3] * x + m[4] * y + m[5]) / d, z }
}

/** 결과 평면의 점(틀과 같은 단위) → 방향 잡은 그림 o. W · H = 방향 잡은 그림 크기 */
export function planeToOriented(W: number, H: number, tilt: Tilt, q: Pt): Pt {
  const p = applyH(projection(W, H, tilt).fwd, q.x, q.y)
  return { x: p.x, y: p.y }
}

/** 방향 잡은 그림 o → 결과 평면의 점(틀과 같은 단위) */
export function orientedToPlane(W: number, H: number, tilt: Tilt, o: Pt): Pt {
  const p = applyH(projection(W, H, tilt).inv, o.x, o.y)
  return { x: p.x, y: p.y }
}

/**
 * 그림 네 귀를 결과 평면으로 보낸 볼록 사각형(틀과 같은 단위).
 * 순서는 방향 잡은 그림의 왼쪽 위 → 오른쪽 위 → 오른쪽 아래 → 왼쪽 아래
 */
export function imageQuad(W: number, H: number, tilt: Tilt | number): [Pt, Pt, Pt, Pt] {
  const t = asTilt(tilt)
  const at = (x: number, y: number): Pt => orientedToPlane(W, H, t, { x, y })
  return [at(0, 0), at(1, 0), at(1, 1), at(0, 1)]
}

/** 볼록 사각형(도는 방향은 어느 쪽이든) 안의 점인가. eps > 0 이면 그만큼 밖까지 안으로 친다 */
export function quadContains(quad: readonly Pt[], p: Pt, eps = 0): boolean {
  let sign = 0
  for (let i = 0; i < quad.length; i++) {
    const a = quad[i]
    const b = quad[(i + 1) % quad.length]
    const ex = b.x - a.x
    const ey = b.y - a.y
    const cross = ex * (p.y - a.y) - ey * (p.x - a.x)
    const lim = eps * Math.hypot(ex, ey)
    if (Math.abs(cross) <= lim) continue
    const sg = cross > 0 ? 1 : -1
    if (sign === 0) sign = sg
    else if (sg !== sign) return false
  }
  return true
}

/** 방향 잡은 그림 크기 */
export function orientedSize(geo: Pick<Geometry, 'rotate90'>, srcW: number, srcH: number): Size {
  return geo.rotate90 % 2 === 1 ? { width: srcH, height: srcW } : { width: srcW, height: srcH }
}

/** 결과 그림 크기(원본 해상도) */
export function outputSize(geo: Geometry, srcW: number, srcH: number): Size {
  const o = orientedSize(geo, srcW, srcH)
  return { width: Math.max(1, Math.round(geo.crop.w * o.width)), height: Math.max(1, Math.round(geo.crop.h * o.height)) }
}

/** 결과 uv → 방향 잡은 그림 o */
export function outputToOriented(geo: Geometry, srcW: number, srcH: number, p: Pt): Pt {
  const { width: W, height: H } = orientedSize(geo, srcW, srcH)
  if (hasPerspective(geo)) return planeToOriented(W, H, geo, { x: geo.crop.x + p.x * geo.crop.w, y: geo.crop.y + p.y * geo.crop.h })
  const qx = (geo.crop.x + p.x * geo.crop.w - 0.5) * W
  const qy = (geo.crop.y + p.y * geo.crop.h - 0.5) * H
  const c = Math.cos(rad(geo.straighten))
  const s = Math.sin(rad(geo.straighten))
  return { x: (c * qx + s * qy) / W + 0.5, y: (-s * qx + c * qy) / H + 0.5 }
}

/** 방향 잡은 그림 o → 결과 uv */
export function orientedToOutput(geo: Geometry, srcW: number, srcH: number, o: Pt): Pt {
  const { width: W, height: H } = orientedSize(geo, srcW, srcH)
  if (hasPerspective(geo)) {
    const q = orientedToPlane(W, H, geo, o)
    return { x: (q.x - geo.crop.x) / geo.crop.w, y: (q.y - geo.crop.y) / geo.crop.h }
  }
  const px = (o.x - 0.5) * W
  const py = (o.y - 0.5) * H
  const c = Math.cos(rad(geo.straighten))
  const s = Math.sin(rad(geo.straighten))
  const qx = c * px - s * py
  const qy = s * px + c * py
  return { x: (qx / W + 0.5 - geo.crop.x) / geo.crop.w, y: (qy / H + 0.5 - geo.crop.y) / geo.crop.h }
}

/** 방향 잡은 그림 o → 원본 uv */
export function orientedToSource(geo: Pick<Geometry, 'rotate90' | 'flipH' | 'flipV'>, o: Pt): Pt {
  let x: number
  let y: number
  switch (geo.rotate90) {
    case 1:
      x = o.y
      y = 1 - o.x
      break
    case 2:
      x = 1 - o.x
      y = 1 - o.y
      break
    case 3:
      x = 1 - o.y
      y = o.x
      break
    default:
      x = o.x
      y = o.y
  }
  return { x: geo.flipH ? 1 - x : x, y: geo.flipV ? 1 - y : y }
}

type Mat3 = [number, number, number, number, number, number, number, number, number]

/**
 * 결과 uv → 방향 잡은 그림 o 의 3×3 행렬(열 우선, GLSL mat3 에 그대로).
 * 사영 행렬이다: t = M * vec3(u, v, 1), o = t.xy / t.z. 원근이 0 이면 셋째 행이 (0, 0, 1) 이라 나눗셈이 없어도 된다.
 * 결과 평면의 가운데에서 t.z = 1, 눈 뒤로 넘어간 곳은 t.z ≤ 0
 */
export function outputToOrientedMatrix(geo: Geometry, srcW: number, srcH: number): Mat3 {
  const { width: W, height: H } = orientedSize(geo, srcW, srcH)
  const { x, y, w, h } = geo.crop
  if (hasPerspective(geo)) {
    const m = mul9(projection(W, H, geo).fwd, [w, 0, x, 0, h, y, 0, 0, 1])
    return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]
  }
  const c = Math.cos(rad(geo.straighten))
  const s = Math.sin(rad(geo.straighten))
  // qx = (x + u w - .5) W, qy = (y + v h - .5) H ; ox = (c qx + s qy)/W + .5 ; oy = (-s qx + c qy)/H + .5
  const a = c * w
  const b = (s * h * H) / W
  const tx = c * (x - 0.5) + (s * (y - 0.5) * H) / W + 0.5
  const d = (-s * w * W) / H
  const e = c * h
  const ty = (-s * (x - 0.5) * W) / H + c * (y - 0.5) + 0.5
  return [a, d, 0, b, e, 0, tx, ty, 1]
}

/** 방향 잡은 그림 o → 원본 uv 의 3×3 행렬(열 우선) */
export function orientedToSourceMatrix(geo: Pick<Geometry, 'rotate90' | 'flipH' | 'flipV'>): Mat3 {
  // x = a ox + b oy + tx ; y = d ox + e oy + ty
  let a = 1
  let b = 0
  let tx = 0
  let d = 0
  let e = 1
  let ty = 0
  if (geo.rotate90 === 1) [a, b, tx, d, e, ty] = [0, 1, 0, -1, 0, 1]
  else if (geo.rotate90 === 2) [a, b, tx, d, e, ty] = [-1, 0, 1, 0, -1, 1]
  else if (geo.rotate90 === 3) [a, b, tx, d, e, ty] = [0, -1, 1, 1, 0, 0]
  if (geo.flipH) [a, b, tx] = [-a, -b, 1 - tx]
  if (geo.flipV) [d, e, ty] = [-d, -e, 1 - ty]
  return [a, d, 0, b, e, 0, tx, ty, 1]
}

export function mulMat3(m: Mat3, n: Mat3): Mat3 {
  const r = new Array<number>(9) as Mat3
  for (let col = 0; col < 3; col++)
    for (let row = 0; row < 3; row++) r[col * 3 + row] = m[row] * n[col * 3] + m[3 + row] * n[col * 3 + 1] + m[6 + row] * n[col * 3 + 2]
  return r
}

/** 결과 uv → 원본 uv 행렬(열 우선) */
export function outputToSourceMatrix(geo: Geometry, srcW: number, srcH: number): Mat3 {
  return mulMat3(orientedToSourceMatrix(geo), outputToOrientedMatrix(geo, srcW, srcH))
}

/** 결과 평면에서 그림 전체를 감싸는 사각형(자르기 화면에서 보여 줄 범위, 센 원근에서는 VIEW_REACH 까지만). tilt 에 Geometry 를 그대로 넘겨도 된다 */
export function rotatedBounds(W: number, H: number, tilt: Tilt | number): CropRect {
  const t = asTilt(tilt)
  if (hasPerspective(t)) {
    const q = imageQuad(W, H, t)
    const x0 = Math.max(0.5 - VIEW_REACH, Math.min(q[0].x, q[1].x, q[2].x, q[3].x))
    const y0 = Math.max(0.5 - VIEW_REACH, Math.min(q[0].y, q[1].y, q[2].y, q[3].y))
    const x1 = Math.min(0.5 + VIEW_REACH, Math.max(q[0].x, q[1].x, q[2].x, q[3].x))
    const y1 = Math.min(0.5 + VIEW_REACH, Math.max(q[0].y, q[1].y, q[2].y, q[3].y))
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
  }
  const c = Math.abs(Math.cos(rad(t.straighten)))
  const s = Math.abs(Math.sin(rad(t.straighten)))
  const hw = (c * W + s * H) / 2
  const hh = (s * W + c * H) / 2
  return { x: 0.5 - hw / W, y: 0.5 - hh / H, w: (2 * hw) / W, h: (2 * hh) / H }
}

const CORNERS: [number, number][] = [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
]

/** 자르기 틀의 네 귀가 모두 그림 안인가(= 그림 네 귀의 볼록 사각형 안인가) */
export function cropInside(crop: CropRect, W: number, H: number, tilt: Tilt | number, eps = 1e-4): boolean {
  const t = asTilt(tilt)
  if (hasPerspective(t)) {
    const m = projection(W, H, t).fwd
    for (const [u, v] of CORNERS) {
      const o = applyH(m, crop.x + u * crop.w, crop.y + v * crop.h)
      if (!(o.z > Z_MIN) || o.x < -eps || o.x > 1 + eps || o.y < -eps || o.y > 1 + eps) return false
    }
    return true
  }
  const c = Math.cos(rad(t.straighten))
  const s = Math.sin(rad(t.straighten))
  for (const [u, v] of CORNERS) {
    const qx = (crop.x + u * crop.w - 0.5) * W
    const qy = (crop.y + v * crop.h - 0.5) * H
    const ox = (c * qx + s * qy) / W + 0.5
    const oy = (-s * qx + c * qy) / H + 0.5
    if (ox < -eps || ox > 1 + eps || oy < -eps || oy > 1 + eps) return false
  }
  return true
}

/** 틀을 중심에서 줄여(필요하면 그림 중심 쪽으로 옮겨) 그림 안에 넣는다. 비율은 유지 */
export function fitCrop(crop: CropRect, W: number, H: number, tilt: Tilt | number): CropRect {
  const t = asTilt(tilt)
  if (cropInside(crop, W, H, t)) return crop
  const cx = crop.x + crop.w / 2
  const cy = crop.y + crop.h / 2
  const at = (k: number, m: number): CropRect => {
    const ncx = 0.5 + (cx - 0.5) * m
    const ncy = 0.5 + (cy - 0.5) * m
    return { x: ncx - (crop.w * k) / 2, y: ncy - (crop.h * k) / 2, w: crop.w * k, h: crop.h * k }
  }
  // 먼저 크기만, 안 되면 중심도 그림 가운데로
  for (const m of [1, 0.75, 0.5, 0.25, 0]) {
    if (!cropInside(at(0.001, m), W, H, t)) continue
    let lo = 0.001
    let hi = 1
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2
      if (cropInside(at(mid, m), W, H, t)) lo = mid
      else hi = mid
    }
    return at(lo, m)
  }
  return { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }
}

/**
 * 틀의 중심 · 비율을 지키며 그림 안에 들어가게 줄인다(이미 안이면 그대로).
 * 중심이 그림 밖이면 fitCrop 으로 넘긴다(중심을 그림 가운데 쪽으로 옮긴다)
 */
export function shrinkCrop(crop: CropRect, W: number, H: number, tilt: Tilt | number, eps = 1e-4): CropRect {
  const t = asTilt(tilt)
  if (cropInside(crop, W, H, t, eps)) return crop
  const cx = crop.x + crop.w / 2
  const cy = crop.y + crop.h / 2
  const at = (k: number): CropRect => ({ x: cx - (crop.w * k) / 2, y: cy - (crop.h * k) / 2, w: crop.w * k, h: crop.h * k })
  if (!cropInside(at(1e-4), W, H, t, eps)) return fitCrop(crop, W, H, t)
  let lo = 1e-4
  let hi = 1
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2
    if (cropInside(at(mid), W, H, t, eps)) lo = mid
    else hi = mid
  }
  return at(lo)
}

/**
 * 기울임 · 원근을 from → to 로 바꿀 때의 틀: 틀 가운데의 그림 내용을 지키고(중심이 그림을 따라간다)
 * 크기 · 비율은 그대로 두되, 그림 밖으로 나가면 중심에서 줄인다. 가장 큰 넓이를 찾아 옮기지 않는다(구도 유지).
 * 끌기에서는 start 틀 · 값을 붙잡아 두고 매번 그 기준에서 부르면, 되돌아올 때 틀도 돌아온다
 */
export function carryCrop(crop: CropRect, W: number, H: number, from: Tilt | number, to: Tilt | number, eps = 1e-4): CropRect {
  const a = asTilt(from)
  const b = asTilt(to)
  if (num(a.straighten) === num(b.straighten) && num(a.vertical) === num(b.vertical) && num(a.horizontal) === num(b.horizontal)) return shrinkCrop(crop, W, H, b, eps)
  const c = orientedToPlane(W, H, b, planeToOriented(W, H, a, { x: crop.x + crop.w / 2, y: crop.y + crop.h / 2 }))
  return shrinkCrop({ x: c.x - crop.w / 2, y: c.y - crop.h / 2, w: crop.w, h: crop.h }, W, H, b, eps)
}

/** 비율 문자열 → 가로/세로(화소 기준). 'original' 은 방향 잡은 그림 비율. 자유면 null */
export function aspectValue(aspect: string | null, W: number, H: number): number | null {
  if (!aspect) return null
  if (aspect === 'original') return W / H
  const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(aspect)
  if (!m) return null
  return Number(m[1]) / Number(m[2])
}

/** 주어진 기울임 · 원근 · 비율(화소 기준 가로/세로, null = 그림 비율)에서 그림 가운데에 들어가는 가장 큰 틀 */
export function maxCrop(W: number, H: number, tilt: Tilt | number, ratio: number | null): CropRect {
  const t = asTilt(tilt)
  const r = ratio ?? W / H
  // 틀 화소 크기 (pw, ph) = k (r, 1) → 정규화 w = k r / W, h = k / H
  const at = (k: number): CropRect => ({ x: 0.5 - (k * r) / W / 2, y: 0.5 - k / H / 2, w: (k * r) / W, h: k / H })
  let lo = 0
  let hi = Math.min(W / r, H) * 1.0001
  if (hasPerspective(t)) {
    // 원근이 있으면 평면의 그림이 원래 크기보다 클 수 있다
    const b = rotatedBounds(W, H, t)
    hi = Math.min((b.w * W) / r, b.h * H) * 1.0001
    // 가운데에 놓는 틀이라 보여 줄 범위(가운데 기준 VIEW_REACH) 안이면 넉넉하다
  }
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2
    if (cropInside(at(mid), W, H, t)) lo = mid
    else hi = mid
  }
  return at(lo)
}

/** 처음 상태(자르기 없음)인가 */
export function isFullCrop(crop: CropRect): boolean {
  return Math.abs(crop.x) < 1e-6 && Math.abs(crop.y) < 1e-6 && Math.abs(crop.w - 1) < 1e-6 && Math.abs(crop.h - 1) < 1e-6
}

// ───────── 보이는 화면 기준 돌리기 · 뒤집기 ─────────

const mapMask = (m: LocalMask, f: (p: Pt) => Pt, swap: boolean, angle: (a: number) => number): LocalMask => {
  const a = f({ x: m.x0, y: m.y0 })
  const b = f({ x: m.x1, y: m.y1 })
  return { ...m, x0: a.x, y0: a.y, x1: b.x, y1: b.y, rx: swap ? m.ry : m.rx, ry: swap ? m.rx : m.ry, angle: angle(m.angle) }
}

/** 보이는 그림을 90도 돌릴 때의 기울임 · 원근(결과 평면이 통째로 돈다) */
function turnTilt(geo: Geometry, dir: 1 | -1): Required<Tilt> {
  const s = geo.straighten
  const v = num(geo.vertical)
  const h = num(geo.horizontal)
  if (v === 0 && h === 0) return { straighten: s, vertical: 0, horizontal: 0 }
  // 한쪽뿐이면 자리만 바뀐다: 시계 방향으로 돌리면 위가 오른쪽으로
  if (h === 0) return { straighten: s, vertical: 0, horizontal: dir === 1 ? v : -v }
  if (v === 0) return { straighten: s, vertical: dir === 1 ? -h : h, horizontal: 0 }
  // 둘 다 있으면 Ry(±v) · Rx(∓h) 를 Rx(a) · Ry(b) · Rz(c) 로 다시 푼다(남는 c 는 기울임에 더한다)
  const a0 = rad(dir === 1 ? -h : h)
  const b0 = rad(dir === 1 ? v : -v)
  const ca = Math.cos(a0)
  const sa = Math.sin(a0)
  const cb = Math.cos(b0)
  const sb = Math.sin(b0)
  // Ry(b0) · Rx(a0), 행 우선
  const R: M9 = [cb, sb * sa, sb * ca, 0, ca, -sa, -sb, cb * sa, cb * ca]
  // 되돌려 돌렸을 때 12 가 11.999999999999998 이 되지 않게 끝자리를 다듬는다
  const tidy = (x: number): number => Math.round(x * 1e9) / 1e9
  return {
    straighten: tidy(s + deg(Math.atan2(R[1], R[0]))),
    vertical: tidy(deg(Math.atan2(-R[5], R[8]))),
    horizontal: tidy(deg(Math.asin(Math.min(1, Math.max(-1, R[2]))))),
  }
}

/** 보이는 그림을 90도 돌린다(dir 1 = 시계, -1 = 반시계). 자르기 틀 · 부분 보정도 같이 돈다 */
export function rotateView(geo: Geometry, masks: LocalMask[], dir: 1 | -1): { geometry: Geometry; masks: LocalMask[] } {
  const { x, y, w, h } = geo.crop
  const crop: CropRect = dir === 1 ? { x: 1 - (y + h), y: x, w: h, h: w } : { x: y, y: 1 - (x + w), w: h, h: w }
  const f = (p: Pt): Pt => (dir === 1 ? { x: 1 - p.y, y: p.x } : { x: p.y, y: 1 - p.x })
  // 뒤집기는 원본 기준이라 홀수 번 돌린 상태에서도 그대로 둔다(orientedToSource 가 순서대로 푼다)
  const rotate90 = ((geo.rotate90 + (dir === 1 ? 1 : 3)) % 4) as 0 | 1 | 2 | 3
  let aspect = geo.aspect
  if (aspect && aspect !== 'original') {
    const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(aspect)
    if (m) aspect = `${m[2]}:${m[1]}`
  }
  return {
    geometry: { ...geo, rotate90, ...turnTilt(geo, dir), crop, aspect },
    masks: masks.map((m) => mapMask(m, f, true, (a) => a)),
  }
}

/** 보이는 그림을 좌우(h) 또는 상하(v)로 뒤집는다 */
export function flipView(geo: Geometry, masks: LocalMask[], axis: 'h' | 'v'): { geometry: Geometry; masks: LocalMask[] } {
  const { x, y, w, h } = geo.crop
  const crop: CropRect = axis === 'h' ? { x: 1 - x - w, y, w, h } : { x, y: 1 - y - h, w, h }
  const f = (p: Pt): Pt => (axis === 'h' ? { x: 1 - p.x, y: p.y } : { x: p.x, y: 1 - p.y })
  // 홀수 번 돌린 상태에서 보이는 좌우는 원본의 상하
  const odd = geo.rotate90 % 2 === 1
  const srcAxis = odd ? (axis === 'h' ? 'v' : 'h') : axis
  return {
    geometry: {
      ...geo,
      flipH: srcAxis === 'h' ? !geo.flipH : geo.flipH,
      flipV: srcAxis === 'v' ? !geo.flipV : geo.flipV,
      straighten: -geo.straighten,
      // 좌우로 뒤집으면 수평 원근이, 상하로 뒤집으면 수직 원근이 뒤집힌다
      vertical: axis === 'v' ? -num(geo.vertical) : num(geo.vertical),
      horizontal: axis === 'h' ? -num(geo.horizontal) : num(geo.horizontal),
      crop,
    },
    masks: masks.map((m) => mapMask(m, f, false, (a) => -a)),
  }
}
