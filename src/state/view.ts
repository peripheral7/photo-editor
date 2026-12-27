// 보기 창 수학(순수). scale = 결과 1화소가 차지하는 캔버스 화소
import type { Size } from '../core/geometry'
import type { ViewTransform } from '../core/types'
import type { ViewState, ViewportBox } from './types'

export const MAX_SCALE = 8
/** 100% 로 치는 오차 */
export const SCALE_EPS = 1e-3

export function canvasSize(box: ViewportBox): Size {
  return { width: Math.max(1, Math.round(box.width * box.dpr)), height: Math.max(1, Math.round(box.height * box.dpr)) }
}

/** 창에 맞춘 배율. pad = 둘레 여백(CSS 화소). 작은 그림은 CSS 1화소 = 그림 1화소까지만 키운다 */
export function fitScale(box: ViewportBox, out: Size, pad: number): number {
  const c = canvasSize(box)
  const availW = Math.max(16, c.width - 2 * pad * box.dpr)
  const availH = Math.max(16, c.height - 2 * pad * box.dpr)
  return Math.min(availW / Math.max(1, out.width), availH / Math.max(1, out.height), box.dpr)
}

/** 그림이 창보다 크면 창을 채우는 범위 안에서만 움직이게 */
export function clampCenter(c: number, canvasPx: number, outPx: number, scale: number): number {
  const half = canvasPx / 2 / Math.max(1e-6, outPx * scale)
  if (half >= 0.5) return 0.5
  return Math.min(1 - half, Math.max(half, c))
}

export function toTransform(view: ViewState, box: ViewportBox, out: Size, pad: number): ViewTransform {
  const c = canvasSize(box)
  const fit = fitScale(box, out, pad)
  if (view.fit) return { width: c.width, height: c.height, scale: fit, cx: 0.5, cy: 0.5 }
  const scale = Math.min(MAX_SCALE, Math.max(fit, view.scale))
  return {
    width: c.width,
    height: c.height,
    scale,
    cx: clampCenter(view.cx, c.width, out.width, scale),
    cy: clampCenter(view.cy, c.height, out.height, scale),
  }
}

/**
 * anchor(보기 창 CSS 좌표) 아래의 그림 점을 그대로 둔 채 배율을 바꾼다.
 * 맞춤보다 작아지면 맞춤으로 돌아간다.
 */
export function zoomAt(vt: ViewTransform, box: ViewportBox, out: Size, pad: number, nextScale: number, anchor?: { x: number; y: number }): ViewState {
  const fit = fitScale(box, out, pad)
  const scale = Math.min(MAX_SCALE, nextScale)
  if (scale <= fit * (1 + SCALE_EPS)) return { fit: true, scale: fit, cx: 0.5, cy: 0.5 }
  const ax = (anchor ? anchor.x * box.dpr : vt.width / 2) - vt.width / 2
  const ay = (anchor ? anchor.y * box.dpr : vt.height / 2) - vt.height / 2
  const u = vt.cx + ax / (out.width * vt.scale)
  const v = vt.cy + ay / (out.height * vt.scale)
  return {
    fit: false,
    scale,
    cx: clampCenter(u - ax / (out.width * scale), vt.width, out.width, scale),
    cy: clampCenter(v - ay / (out.height * scale), vt.height, out.height, scale),
  }
}
