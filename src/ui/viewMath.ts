// 좌표 변환 — 오버레이(자르기 틀 · 부분 보정 손잡이 · 스포이드)가 쓴다.
//
// 좌표계 넷:
//   screen    보기 창(.viewport) 왼쪽 위 기준 CSS 화소 — 오버레이 안에서 left/top 으로 그대로 쓴다
//   uv        결과 그림 0..1(화면용 기하로 자른 뒤)
//   tilted    결과 평면 0..1(원근 → 기울임을 건 뒤, 원근이 0 이면 기울인 좌표계) — CropRect 가 사는 곳(types.ts CropRect 주석)
//   oriented  방향 잡은 그림 0..1 — LocalMask 좌표 · renderer.sampleSource(u, v)
//
// 쓰는 법:
//   const map = useViewMap()                 // 보기 · 기하 · 창 크기가 바뀌면 새 값
//   const p = map.orientedToScreen({ x: mask.x0, y: mask.y0 })
//   const o = map.screenToOriented(map.fromClient(e))   // 포인터 이벤트 → 그림 좌표
import { useMemo } from 'react'
import { orientedSize, orientedToOutput, outputToOriented, type Pt, type Size } from '../core/geometry'
import type { Geometry, ViewTransform } from '../core/types'
import { runtime, useDisplayGeometry, useEditor, useOutSize, useSourceSize, useViewTransform, type ViewportBox } from '../state'

export interface ViewMap {
  box: ViewportBox
  view: ViewTransform
  /** 화면용 기하(자르기 도구에서는 그림 전체) */
  geometry: Geometry
  /** 올라간 그림 크기(방향 잡기 전) */
  source: Size
  /** 방향 잡은 그림 크기 */
  oriented: Size
  /** 화면에 그리는 결과 그림 크기(원본 해상도) */
  out: Size
  /** 결과 그림 1화소 = CSS 화소 몇 개 */
  pxPerPixel: number
  /** 결과 그림이 화면에서 차지하는 사각형(CSS 화소) */
  imageRect: { left: number; top: number; width: number; height: number }
  uvToScreen(p: Pt): Pt
  screenToUv(p: Pt): Pt
  tiltedToScreen(p: Pt): Pt
  screenToTilted(p: Pt): Pt
  orientedToScreen(p: Pt): Pt
  screenToOriented(p: Pt): Pt
  /** 포인터 이벤트(clientX · clientY) → screen */
  fromClient(e: { clientX: number; clientY: number }): Pt
}

export function makeViewMap(box: ViewportBox, view: ViewTransform, geometry: Geometry, source: Size, out: Size): ViewMap {
  const k = view.scale / box.dpr
  const w = out.width * k
  const h = out.height * k
  const left = box.width / 2 - view.cx * w
  const top = box.height / 2 - view.cy * h
  const srcW = Math.max(1, source.width)
  const srcH = Math.max(1, source.height)
  const uvToScreen = (p: Pt): Pt => ({ x: left + p.x * w, y: top + p.y * h })
  const screenToUv = (p: Pt): Pt => ({ x: (p.x - left) / w, y: (p.y - top) / h })
  const { crop } = geometry
  return {
    box,
    view,
    geometry,
    source,
    oriented: orientedSize(geometry, srcW, srcH),
    out,
    pxPerPixel: k,
    imageRect: { left, top, width: w, height: h },
    uvToScreen,
    screenToUv,
    tiltedToScreen: (p) => uvToScreen({ x: (p.x - crop.x) / crop.w, y: (p.y - crop.y) / crop.h }),
    screenToTilted: (p) => {
      const uv = screenToUv(p)
      return { x: crop.x + uv.x * crop.w, y: crop.y + uv.y * crop.h }
    },
    orientedToScreen: (p) => uvToScreen(orientedToOutput(geometry, srcW, srcH, p)),
    screenToOriented: (p) => outputToOriented(geometry, srcW, srcH, screenToUv(p)),
    fromClient: (e) => {
      const r = runtime.stage?.getBoundingClientRect()
      return r ? { x: e.clientX - r.left, y: e.clientY - r.top } : { x: e.clientX, y: e.clientY }
    },
  }
}

/** 지금 보기 창의 좌표 변환 */
export function useViewMap(): ViewMap {
  const box = useEditor((s) => s.box)
  const view = useViewTransform()
  const geometry = useDisplayGeometry()
  const source = useSourceSize()
  const out = useOutSize()
  return useMemo(() => makeViewMap(box, view, geometry, source, out), [box, view, geometry, source, out])
}

/** 훅 밖에서(이벤트 처리 중) 지금 값으로 */
export function currentViewMap(): ViewMap {
  const s = useEditor.getState()
  const d = s.current()
  return makeViewMap(s.box, s.viewTransform(), s.displayGeometry(), { width: d?.width ?? 0, height: d?.height ?? 0 }, s.outSize())
}
