// 부분 보정 범위 계산(순수) — 엔진(engine/glsl/mask.ts)과 같은 뜻.
//   선형: (x0,y0) 에서 100%, (x1,y1) 에서 0%. 두 점 사이가 전이 구간이고 경계선은 그 선분에 수직(방향 잡은 그림의 화소 기준)
//   원형: 중심 (x0,y0), 반지름 rx·W, ry·H 화소, angle 도만큼 시계 방향으로 돈 타원. feather 는 바깥 테두리에서 안쪽으로
import { outputToOriented, type Pt, type Size } from '../../core/geometry'
import type { Geometry, LocalMask, MaskType } from '../../core/types'

const rad = (deg: number): number => (deg * Math.PI) / 180

export const MASK_MIN_RADIUS = 0.01
export const MASK_MAX_RADIUS = 3
/** 그림 밖으로 둘 수 있는 한계(0..1 기준) */
const POS_MIN = -1
const POS_MAX = 2

export const clampPos = (v: number): number => Math.min(POS_MAX, Math.max(POS_MIN, v))
const clampRadius = (v: number): number => Math.min(MASK_MAX_RADIUS, Math.max(MASK_MIN_RADIUS, v))

/** 타원 축 방향(화소 공간 단위 벡터). ex = rx 축, ey = ry 축 */
export function axes(angle: number): { ex: Pt; ey: Pt } {
  const c = Math.cos(rad(angle))
  const s = Math.sin(rad(angle))
  return { ex: { x: c, y: s }, ey: { x: -s, y: c } }
}

/** 타원 위의 점(방향 잡은 그림 0..1). u · v = 축 방향 배율(1 = 테두리) */
export function ellipsePoint(m: LocalMask, o: Size, u: number, v: number): Pt {
  const { ex, ey } = axes(m.angle)
  const a = m.rx * o.width
  const b = m.ry * o.height
  return { x: m.x0 + (ex.x * a * u + ey.x * b * v) / o.width, y: m.y0 + (ex.y * a * u + ey.y * b * v) / o.height }
}

/** 방향 잡은 그림의 점 → 타원 축 좌표(1 = 테두리) */
export function ellipseLocal(m: LocalMask, o: Size, p: Pt): Pt {
  const { ex, ey } = axes(m.angle)
  const dx = (p.x - m.x0) * o.width
  const dy = (p.y - m.y0) * o.height
  return { x: (dx * ex.x + dy * ex.y) / Math.max(1e-6, m.rx * o.width), y: (dx * ey.x + dy * ey.y) / Math.max(1e-6, m.ry * o.height) }
}

/** 엔진과 같은 가중치 0..1(뒤집기 반영) — 시험 · 확인용 */
export function maskWeightAt(m: LocalMask, o: Size, p: Pt): number {
  const smooth = (e0: number, e1: number, x: number): number => {
    const k = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
    return k * k * (3 - 2 * k)
  }
  let w: number
  if (m.type === 'linear') {
    const ax = m.x0 * o.width
    const ay = m.y0 * o.height
    const bx = m.x1 * o.width - ax
    const by = m.y1 * o.height - ay
    const k = ((p.x * o.width - ax) * bx + (p.y * o.height - ay) * by) / Math.max(bx * bx + by * by, 1e-6)
    w = 1 - smooth(0, 1, k)
  } else {
    const l = ellipseLocal(m, o, p)
    w = 1 - smooth(1 - Math.max(m.feather / 100, 1e-3), 1, Math.hypot(l.x, l.y))
  }
  return m.invert ? 1 - w : w
}

type MaskPatch = Partial<Omit<LocalMask, 'id' | 'type' | 'adj'>>

/** 통째로 옮기기: 기준점(선형 = 두 점의 가운데, 원형 = 중심)이 p 로 */
export function moveMask(m: LocalMask, p: Pt): MaskPatch {
  if (m.type === 'radial') {
    const x = clampPos(p.x)
    const y = clampPos(p.y)
    return { x0: x, y0: y, x1: x, y1: y }
  }
  const dx = clampPos(p.x) - (m.x0 + m.x1) / 2
  const dy = clampPos(p.y) - (m.y0 + m.y1) / 2
  return { x0: m.x0 + dx, y0: m.y0 + dy, x1: m.x1 + dx, y1: m.y1 + dy }
}

/** 축 손잡이를 p 로: axis 'x' = rx, 'y' = ry. both = 두 반지름을 같은 배율로 */
export function resizeRadial(m: LocalMask, o: Size, axis: 'x' | 'y', p: Pt, both: boolean): MaskPatch {
  const l = ellipseLocal(m, o, p)
  const k = Math.abs(axis === 'x' ? l.x : l.y)
  if (both) {
    const lim = Math.min(Math.max(k, MASK_MIN_RADIUS / Math.min(m.rx, m.ry)), MASK_MAX_RADIUS / Math.max(m.rx, m.ry))
    return { rx: m.rx * lim, ry: m.ry * lim }
  }
  return axis === 'x' ? { rx: clampRadius(m.rx * k) } : { ry: clampRadius(m.ry * k) }
}

/** 돌리기 손잡이를 p 로. opposite = 손잡이가 rx 축의 반대쪽 끝에 놓였을 때. snap = 15도 걸음 */
export function rotateRadial(m: LocalMask, o: Size, p: Pt, snap: boolean, opposite = false): MaskPatch {
  const raw = (Math.atan2((p.y - m.y0) * o.height, (p.x - m.x0) * o.width) * 180) / Math.PI + (opposite ? 180 : 0)
  const deg = ((((raw + 180) % 360) + 360) % 360) - 180
  const angle = snap ? Math.round(deg / 15) * 15 : Math.round(deg * 10) / 10
  return { angle: angle === -180 ? 180 : angle }
}

/** 부드러움 손잡이(안쪽 타원 위)를 p 로 */
export function featherRadial(m: LocalMask, o: Size, p: Pt): MaskPatch {
  const l = ellipseLocal(m, o, p)
  return { feather: Math.round(Math.min(100, Math.max(0, (1 - Math.hypot(l.x, l.y)) * 100))) }
}

/** 새 부분 보정의 자리: 지금 보이는(자른) 그림의 가운데에, 화면에서 반듯하게 */
export function placeMask(type: MaskType, geo: Geometry, srcW: number, srcH: number): MaskPatch {
  const at = (u: number, v: number): Pt => outputToOriented(geo, srcW, srcH, { x: u, y: v })
  if (type === 'linear') {
    const a = at(0.5, 0.2)
    const b = at(0.5, 0.6)
    return { x0: a.x, y0: a.y, x1: b.x, y1: b.y }
  }
  const c = at(0.5, 0.5)
  return { x0: c.x, y0: c.y, x1: c.x, y1: c.y, rx: 0.3 * geo.crop.w, ry: 0.3 * geo.crop.h, angle: geo.straighten === 0 ? 0 : -geo.straighten }
}
