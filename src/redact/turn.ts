// 보이는 그림을 돌리거나 뒤집을 때 가릴 네모도 같이(방향 잡은 그림 좌표라서) — 순수 계산
import type { RedactItem } from '../core/types'

/** 시계 방향(1) · 반시계 방향(-1) 90도 */
export function turnRedact(items: RedactItem[], dir: 1 | -1): RedactItem[] {
  return items.map((r) => (dir === 1 ? { ...r, x: 1 - (r.y + r.h), y: r.x, w: r.h, h: r.w } : { ...r, x: r.y, y: 1 - (r.x + r.w), w: r.h, h: r.w }))
}

/** 좌우(h) · 상하(v) 뒤집기 */
export function flipRedact(items: RedactItem[], axis: 'h' | 'v'): RedactItem[] {
  return items.map((r) => (axis === 'h' ? { ...r, x: 1 - r.x - r.w } : { ...r, y: 1 - r.y - r.h }))
}
