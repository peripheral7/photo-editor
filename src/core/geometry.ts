// 자르기 · 돌리기 · 뒤집기 좌표 한 곳. 좌표계 뜻은 types.ts 의 CropRect · LocalMask 주석.
//   원본 uv ─(뒤집기 → 90도 돌리기)→ 방향 잡은 그림 o(0..1) ─(기울임 · 자르기)→ 결과 uv(0..1)
import type { CropRect, Geometry, LocalMask } from './types'

export interface Size {
  width: number
  height: number
}

export interface Pt {
  x: number
  y: number
}

const rad = (deg: number): number => (deg * Math.PI) / 180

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
  const qx = (geo.crop.x + p.x * geo.crop.w - 0.5) * W
  const qy = (geo.crop.y + p.y * geo.crop.h - 0.5) * H
  const c = Math.cos(rad(geo.straighten))
  const s = Math.sin(rad(geo.straighten))
  return { x: (c * qx + s * qy) / W + 0.5, y: (-s * qx + c * qy) / H + 0.5 }
}

/** 방향 잡은 그림 o → 결과 uv */
export function orientedToOutput(geo: Geometry, srcW: number, srcH: number, o: Pt): Pt {
  const { width: W, height: H } = orientedSize(geo, srcW, srcH)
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
 * 결과 uv → 방향 잡은 그림 o 의 3×3 행렬(열 우선, GLSL mat3 에 그대로). o = M * vec3(u, v, 1)
 */
export function outputToOrientedMatrix(geo: Geometry, srcW: number, srcH: number): Mat3 {
  const { width: W, height: H } = orientedSize(geo, srcW, srcH)
  const c = Math.cos(rad(geo.straighten))
  const s = Math.sin(rad(geo.straighten))
  const { x, y, w, h } = geo.crop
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

/** 기울인 좌표계에서 그림 전체를 감싸는 사각형(자르기 화면에서 보여 줄 범위) */
export function rotatedBounds(W: number, H: number, straighten: number): CropRect {
  const c = Math.abs(Math.cos(rad(straighten)))
  const s = Math.abs(Math.sin(rad(straighten)))
  const hw = (c * W + s * H) / 2
  const hh = (s * W + c * H) / 2
  return { x: 0.5 - hw / W, y: 0.5 - hh / H, w: (2 * hw) / W, h: (2 * hh) / H }
}

/** 자르기 틀의 네 귀가 모두 그림 안인가 */
export function cropInside(crop: CropRect, W: number, H: number, straighten: number, eps = 1e-4): boolean {
  const c = Math.cos(rad(straighten))
  const s = Math.sin(rad(straighten))
  for (const [u, v] of [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ]) {
    const qx = (crop.x + u * crop.w - 0.5) * W
    const qy = (crop.y + v * crop.h - 0.5) * H
    const ox = (c * qx + s * qy) / W + 0.5
    const oy = (-s * qx + c * qy) / H + 0.5
    if (ox < -eps || ox > 1 + eps || oy < -eps || oy > 1 + eps) return false
  }
  return true
}

/** 틀을 중심에서 줄여(필요하면 그림 중심 쪽으로 옮겨) 그림 안에 넣는다. 비율은 유지 */
export function fitCrop(crop: CropRect, W: number, H: number, straighten: number): CropRect {
  if (cropInside(crop, W, H, straighten)) return crop
  const cx = crop.x + crop.w / 2
  const cy = crop.y + crop.h / 2
  const at = (k: number, m: number): CropRect => {
    const ncx = 0.5 + (cx - 0.5) * m
    const ncy = 0.5 + (cy - 0.5) * m
    return { x: ncx - (crop.w * k) / 2, y: ncy - (crop.h * k) / 2, w: crop.w * k, h: crop.h * k }
  }
  // 먼저 크기만, 안 되면 중심도 그림 가운데로
  for (const m of [1, 0.75, 0.5, 0.25, 0]) {
    if (!cropInside(at(0.001, m), W, H, straighten)) continue
    let lo = 0.001
    let hi = 1
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2
      if (cropInside(at(mid, m), W, H, straighten)) lo = mid
      else hi = mid
    }
    return at(lo, m)
  }
  return { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }
}

/** 비율 문자열 → 가로/세로(화소 기준). 'original' 은 방향 잡은 그림 비율. 자유면 null */
export function aspectValue(aspect: string | null, W: number, H: number): number | null {
  if (!aspect) return null
  if (aspect === 'original') return W / H
  const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(aspect)
  if (!m) return null
  return Number(m[1]) / Number(m[2])
}

/** 주어진 각도 · 비율(화소 기준 가로/세로, null = 그림 비율)에서 그림 가운데에 들어가는 가장 큰 틀 */
export function maxCrop(W: number, H: number, straighten: number, ratio: number | null): CropRect {
  const r = ratio ?? W / H
  // 틀 화소 크기 (pw, ph) = k (r, 1) → 정규화 w = k r / W, h = k / H
  const at = (k: number): CropRect => ({ x: 0.5 - (k * r) / W / 2, y: 0.5 - k / H / 2, w: (k * r) / W, h: k / H })
  let lo = 0
  let hi = Math.min(W / r, H) * 1.0001
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2
    if (cropInside(at(mid), W, H, straighten)) lo = mid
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
    geometry: { ...geo, rotate90, crop, aspect },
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
      crop,
    },
    masks: masks.map((m) => mapMask(m, f, false, (a) => -a)),
  }
}
