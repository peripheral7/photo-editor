// 자르기 틀 계산(순수). 틀은 기울인 좌표계의 축 정렬 사각형, 그림은 그 안에서 기운 사각형.
// 안팎 판정은 core/geometry 의 cropInside 하나로 한다.
import { cropInside, fitCrop, rotateView, flipView, type Pt } from '../../core/geometry'
import type { CropRect, Geometry, LocalMask } from '../../core/types'

export type CropHandle = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se'

/** 틀 한 변의 최소(원본 화소) */
export const MIN_CROP_PX = 32
/** 안쪽 판정 여유 — 밖으로 한 화소도 안 나가게 거의 0 */
const EPS = 1e-9
const SNAP = 1e-6
const STEPS = 30

interface Box {
  l: number
  t: number
  r: number
  b: number
}

const rad = (deg: number): number => (deg * Math.PI) / 180

const toBox = (c: CropRect, W: number, H: number): Box => ({ l: c.x * W, t: c.y * H, r: (c.x + c.w) * W, b: (c.y + c.h) * H })

// 가장자리에 닿은 값은 정확히 0 · 1 로
const edge = (v: number): number => (Math.abs(v) < SNAP ? 0 : Math.abs(v - 1) < SNAP ? 1 : v)

function snapRect(c: CropRect): CropRect {
  const x0 = edge(c.x)
  const y0 = edge(c.y)
  const x1 = edge(c.x + c.w)
  const y1 = edge(c.y + c.h)
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}

const toRect = (b: Box, W: number, H: number): CropRect => snapRect({ x: b.l / W, y: b.t / H, w: (b.r - b.l) / W, h: (b.b - b.t) / H })

const lerp = (a: Box, b: Box, k: number): Box => ({ l: a.l + (b.l - a.l) * k, t: a.t + (b.t - a.t) * k, r: a.r + (b.r - a.r) * k, b: a.b + (b.b - a.b) * k })

/** 네 귀가 그림 안인가(여유 없이) */
export function insideImage(crop: CropRect, W: number, H: number, deg: number): boolean {
  return cropInside(crop, W, H, deg, EPS)
}

// from(안) → to 로 가는 길에서 안에 남는 가장 먼 곳. 안쪽 집합이 볼록이라 한 번만 넘는다
function reach(from: Box, to: Box, ok: (b: Box) => boolean): Box {
  if (ok(to)) return to
  let lo = 0
  let hi = 1
  for (let i = 0; i < STEPS; i++) {
    const mid = (lo + hi) / 2
    if (ok(lerp(from, to, mid))) lo = mid
    else hi = mid
  }
  return lerp(from, to, lo)
}

/** 중심을 둔 채 줄여 그림 안에 넣는다. 중심이 밖이면 core 의 fitCrop 으로 옮긴 뒤 다시 */
export function shrinkInside(crop: CropRect, W: number, H: number, deg: number): CropRect {
  if (insideImage(crop, W, H, deg)) return crop
  const cx = crop.x + crop.w / 2
  const cy = crop.y + crop.h / 2
  const at = (k: number): CropRect => ({ x: cx - (crop.w * k) / 2, y: cy - (crop.h * k) / 2, w: crop.w * k, h: crop.h * k })
  if (!insideImage(at(1e-4), W, H, deg)) {
    const moved = fitCrop(crop, W, H, deg)
    // fitCrop 의 여유(1e-4)만큼 더 줄인다
    return insideImage(moved, W, H, deg) ? moved : shrinkInside({ x: moved.x + moved.w * 0.001, y: moved.y + moved.h * 0.001, w: moved.w * 0.998, h: moved.h * 0.998 }, W, H, deg)
  }
  let lo = 1e-4
  let hi = 1
  for (let i = 0; i < STEPS; i++) {
    const mid = (lo + hi) / 2
    if (insideImage(at(mid), W, H, deg)) lo = mid
    else hi = mid
  }
  const snapped = snapRect(at(lo))
  return insideImage(snapped, W, H, deg) ? snapped : at(lo)
}

/** 틀 크기는 그대로, 중심만 그림 안에 들어오게 옮긴다(크기가 안 들어가면 그대로 돌려준다) */
function clampCenter(cx: number, cy: number, pw: number, ph: number, W: number, H: number, deg: number): Pt {
  const c = Math.cos(rad(deg))
  const s = Math.sin(rad(deg))
  // 방향 잡은 그림 축에서 본 틀의 반폭
  const ew = (Math.abs(c) * pw + Math.abs(s) * ph) / 2
  const eh = (Math.abs(s) * pw + Math.abs(c) * ph) / 2
  const qx = cx - W / 2
  const qy = cy - H / 2
  let ox = c * qx + s * qy
  let oy = -s * qx + c * qy
  const mx = Math.max(0, W / 2 - ew)
  const my = Math.max(0, H / 2 - eh)
  ox = Math.min(mx, Math.max(-mx, ox))
  oy = Math.min(my, Math.max(-my, oy))
  return { x: c * ox - s * oy + W / 2, y: s * ox + c * oy + H / 2 }
}

// 화소 크기 (pw, ph) 의 틀을 (cx, cy) 가까이에 가장 크게 놓는다: 넘치면 줄이고, 밖이면 옮긴다
function settle(cx: number, cy: number, pw: number, ph: number, W: number, H: number, deg: number): CropRect {
  const c = Math.abs(Math.cos(rad(deg)))
  const s = Math.abs(Math.sin(rad(deg)))
  const ew = (c * pw + s * ph) / 2
  const eh = (s * pw + c * ph) / 2
  const k = Math.min(1, W / 2 / ew, H / 2 / eh)
  const w = pw * k
  const h = ph * k
  const p = clampCenter(cx, cy, w, h, W, H, deg)
  const rect = toRect({ l: p.x - w / 2, t: p.y - h / 2, r: p.x + w / 2, b: p.y + h / 2 }, W, H)
  return shrinkInside(rect, W, H, deg)
}

/** 틀 옮기기: start 에서 (dx, dy)(기울인 좌표 0..1)만큼. 그림 가장자리에서는 미끄러진다 */
export function moveCrop(start: CropRect, dx: number, dy: number, W: number, H: number, deg: number): CropRect {
  const b = toBox(start, W, H)
  const pw = b.r - b.l
  const ph = b.b - b.t
  const p = clampCenter((b.l + b.r) / 2 + dx * W, (b.t + b.b) / 2 + dy * H, pw, ph, W, H, deg)
  const rect = toRect({ l: p.x - pw / 2, t: p.y - ph / 2, r: p.x + pw / 2, b: p.y + ph / 2 }, W, H)
  return insideImage(rect, W, H, deg) ? rect : shrinkInside(rect, W, H, deg)
}

/**
 * 손잡이 끌기: handle 이 가리키는 귀 · 변을 pt(기울인 좌표 0..1)로.
 * ratio(화소 가로/세로)가 있으면 맞은편 귀 · 변 가운데를 붙잡고 비율을 지킨다.
 */
export function resizeCrop(start: CropRect, handle: CropHandle, pt: Pt, W: number, H: number, deg: number, ratio: number | null): CropRect {
  const s = toBox(start, W, H)
  const sw = s.r - s.l
  const sh = s.b - s.t
  const px = pt.x * W
  const py = pt.y * H
  const west = handle.includes('w')
  const east = handle.includes('e')
  const north = handle.includes('n')
  const south = handle.includes('s')
  const ok = (b: Box): boolean => insideImage(toRect(b, W, H), W, H, deg)

  if (ratio === null) {
    const minW = Math.min(MIN_CROP_PX, sw)
    const minH = Math.min(MIN_CROP_PX, sh)
    let b = s
    if (west) b = reach(b, { ...b, l: Math.min(px, s.r - minW) }, ok)
    else if (east) b = reach(b, { ...b, r: Math.max(px, s.l + minW) }, ok)
    if (north) b = reach(b, { ...b, t: Math.min(py, s.b - minH) }, ok)
    else if (south) b = reach(b, { ...b, b: Math.max(py, s.t + minH) }, ok)
    return toRect(b, W, H)
  }

  const minW = Math.max(MIN_CROP_PX, MIN_CROP_PX * ratio)
  // 처음 틀 안에 드는 아주 작은 틀에서 시작해 바라는 크기까지 키운다
  const seedW = Math.min(sw, sh * ratio) * 0.01
  const seedH = seedW / ratio
  const corner = (west || east) && (north || south)
  if (corner) {
    const ax = west ? s.r : s.l
    const ay = north ? s.b : s.t
    // 포인터를 대각선에 내린 자리로
    const along = ((west ? ax - px : px - ax) * ratio + (north ? ay - py : py - ay)) / (ratio * ratio + 1)
    const w = Math.max(along * ratio, minW)
    const h = w / ratio
    const make = (bw: number, bh: number): Box => ({ l: west ? ax - bw : ax, r: west ? ax : ax + bw, t: north ? ay - bh : ay, b: north ? ay : ay + bh })
    return toRect(reach(make(seedW, seedH), make(w, h), ok), W, H)
  }
  if (west || east) {
    const ax = west ? s.r : s.l
    const cy = (s.t + s.b) / 2
    const w = Math.max(west ? ax - px : px - ax, minW)
    const make = (bw: number): Box => ({ l: west ? ax - bw : ax, r: west ? ax : ax + bw, t: cy - bw / ratio / 2, b: cy + bw / ratio / 2 })
    return toRect(reach(make(seedW), make(w), ok), W, H)
  }
  const ay = north ? s.b : s.t
  const cx = (s.l + s.r) / 2
  const h = Math.max(north ? ay - py : py - ay, minW / ratio)
  const make = (bh: number): Box => ({ t: north ? ay - bh : ay, b: north ? ay : ay + bh, l: cx - (bh * ratio) / 2, r: cx + (bh * ratio) / 2 })
  return toRect(reach(make(seedH), make(h), ok), W, H)
}

/** 지금 틀을 그 비율로 가장 크게: 틀을 감싸는 크기로 키운 뒤 그림 안에 들어오게 줄이고 옮긴다 */
export function fitAspect(crop: CropRect, W: number, H: number, deg: number, ratio: number): CropRect {
  const b = toBox(crop, W, H)
  const pw = b.r - b.l
  const ph = b.b - b.t
  const wide = pw / ph > ratio
  return settle((b.l + b.r) / 2, (b.t + b.b) / 2, wide ? pw : ph * ratio, wide ? pw / ratio : ph, W, H, deg)
}

/** 틀의 가로 · 세로를 맞바꾼다(같은 자리 가까이, 그림 안에서 가장 크게) */
export function swapCrop(crop: CropRect, W: number, H: number, deg: number): CropRect {
  const b = toBox(crop, W, H)
  return settle((b.l + b.r) / 2, (b.t + b.b) / 2, b.b - b.t, b.r - b.l, W, H, deg)
}

/**
 * 기울임 바꾸기: 틀 가운데의 그림 내용을 지키며(틀이 그림과 같이 돈다) 각도를 바꾸고, 밖으로 나가면 중심에서 줄인다.
 * start 는 끌기 시작 때의 틀 — 같은 끌기에서 되돌아오면 틀도 돌아온다.
 */
export function rotateCrop(start: CropRect, startDeg: number, deg: number, W: number, H: number): CropRect {
  if (deg === startDeg) return start
  const c0 = Math.cos(rad(startDeg))
  const s0 = Math.sin(rad(startDeg))
  const qx = (start.x + start.w / 2 - 0.5) * W
  const qy = (start.y + start.h / 2 - 0.5) * H
  const ox = c0 * qx + s0 * qy
  const oy = -s0 * qx + c0 * qy
  const c = Math.cos(rad(deg))
  const s = Math.sin(rad(deg))
  const nx = (c * ox - s * oy) / W + 0.5
  const ny = (s * ox + c * oy) / H + 0.5
  return shrinkInside({ x: nx - start.w / 2, y: ny - start.h / 2, w: start.w, h: start.h }, W, H, deg)
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))

/** 비율 문자열의 가로 · 세로를 맞바꾼다. 'original' 은 방향 잡은 그림의 세로:가로 */
export function swapAspect(aspect: string, W: number, H: number): string {
  if (aspect === 'original') {
    const g = gcd(Math.round(W), Math.round(H)) || 1
    return `${Math.round(H) / g}:${Math.round(W) / g}`
  }
  const m = /^([\d.]+):([\d.]+)$/.exec(aspect)
  return m ? `${m[2]}:${m[1]}` : aspect
}

/** 돌리기 · 뒤집기 · 기울임 · 자르기를 모두 처음으로. 부분 보정은 그림을 따라 제자리로 돌아온다 */
export function resetGeometry(geometry: Geometry, masks: LocalMask[]): { geometry: Geometry; masks: LocalMask[] } {
  let cur = { geometry, masks }
  for (let i = 0; i < 4 && cur.geometry.rotate90 !== 0; i++) cur = rotateView(cur.geometry, cur.masks, -1)
  if (cur.geometry.flipH) cur = flipView(cur.geometry, cur.masks, 'h')
  if (cur.geometry.flipV) cur = flipView(cur.geometry, cur.masks, 'v')
  return { geometry: { rotate90: 0, flipH: false, flipV: false, straighten: 0, crop: { x: 0, y: 0, w: 1, h: 1 }, aspect: null }, masks: cur.masks }
}
