// 자르기 한 판 — 패널과 보기 창 틀이 같이 쓰는 동작.
// 들어올 때 값을 기억해 두고, 취소하면 그 값으로 돌아간다.
import { aspectValue, orientedSize, type Size } from '../../core/geometry'
import { paramsEqual } from '../../core/params'
import type { CropRect, EditParams, Geometry } from '../../core/types'
import { editor, sliderSpec, useEditor, type Doc } from '../../state'
import { fitAspect, moveCrop, resetGeometry, resizeCrop, rotateCrop, shrinkInside, swapAspect, swapCrop, type CropHandle } from './cropMath'

const L_CROP = { ko: '자르기', en: 'Crop' }
const L_STRAIGHTEN = { ko: '기울임', en: 'Straighten' }
const L_ASPECT = { ko: '자르기 비율', en: 'Crop ratio' }
const L_CANCEL = { ko: '자르기 취소', en: 'Cancel crop' }
const L_RESET = { ko: '자르기 처음으로', en: 'Reset crop' }

export const CROP_LABELS = { crop: L_CROP, straighten: L_STRAIGHTEN }

interface Snapshot {
  docId: string
  params: EditParams
  /** 그때 기록 칸(끄는 중이었으면 -1) */
  index: number
}

let snap: Snapshot | null = null
// 기울임 끌기의 기준 틀: 같은 끌기에서 되돌아오면 틀도 돌아온다
let tiltBase: { crop: CropRect; deg: number; out: Geometry } | null = null

function remember(): void {
  const s = useEditor.getState()
  const d = s.current()
  tiltBase = null
  if (s.tool !== 'crop' || !d) {
    snap = null
    return
  }
  if (snap?.docId === d.id) return
  snap = { docId: d.id, params: d.params, index: !d.dirty && d.history[d.historyIndex]?.params === d.params ? d.historyIndex : -1 }
}

useEditor.subscribe((s) => `${s.tool}|${s.currentId ?? ''}`, remember)
remember()

/** 방향 잡은 그림 크기(그림이 아직 없으면 null) */
function orientedOf(d: Doc | null): Size | null {
  if (!d || d.width === 0) return null
  return orientedSize(d.params.geometry, d.width, d.height)
}

const round1 = (v: number): number => Math.round(v * 10) / 10

function setGeometry(fn: (g: Geometry, o: Size) => Geometry): void {
  const s = editor()
  const o = orientedOf(s.current())
  if (!o) return
  s.update((p) => {
    const next = fn(p.geometry, o)
    return next === p.geometry ? p : { ...p, geometry: next }
  })
}

/** 지금 비율(화소 가로/세로). 자유면 null */
export function lockedRatio(): number | null {
  const d = editor().current()
  const o = orientedOf(d)
  return d && o ? aspectValue(d.params.geometry.aspect, o.width, o.height) : null
}

/** 틀 옮기기(끄는 중). start = 끌기 시작 때의 틀, dx · dy = 기울인 좌표 0..1 */
export function dragMove(start: CropRect, dx: number, dy: number): void {
  setGeometry((g, o) => ({ ...g, crop: moveCrop(start, dx, dy, o.width, o.height, g.straighten) }))
}

/** 손잡이 끌기(끄는 중). pt = 손잡이가 갈 곳(기울인 좌표 0..1) */
export function dragResize(start: CropRect, handle: CropHandle, pt: { x: number; y: number }): void {
  setGeometry((g, o) => ({ ...g, crop: resizeCrop(start, handle, pt, o.width, o.height, g.straighten, aspectValue(g.aspect, o.width, o.height)) }))
}

/** 끌기 시작 때 부른다: 틀이 그림 밖이면(저장본 등) 먼저 안으로 */
export function startCrop(): CropRect | null {
  const d = editor().current()
  const o = orientedOf(d)
  if (!d || !o) return null
  const g = d.params.geometry
  const safe = shrinkInside(g.crop, o.width, o.height, g.straighten)
  if (safe !== g.crop) setGeometry((cur) => ({ ...cur, crop: safe }))
  return safe
}

/** 기울임(끄는 중). 놓으면 commitCrop('straighten') */
export function straightenTo(deg: number): void {
  const spec = sliderSpec('geometry.straighten')
  const next = round1(Math.min(spec.max, Math.max(spec.min, deg)))
  setGeometry((g, o) => {
    if (!tiltBase || tiltBase.out !== g) tiltBase = { crop: shrinkInside(g.crop, o.width, o.height, g.straighten), deg: g.straighten, out: g }
    if (next === g.straighten) return g
    const out = { ...g, straighten: next, crop: rotateCrop(tiltBase.crop, tiltBase.deg, next, o.width, o.height) }
    tiltBase.out = out
    return out
  })
}

export function commitCrop(kind: keyof typeof CROP_LABELS = 'crop'): void {
  editor().commit(CROP_LABELS[kind])
}

/** 비율 고르기: null = 자유(틀은 그대로), 그 밖은 지금 틀을 그 비율로 가장 크게 */
export function setAspect(aspect: string | null): void {
  setGeometry((g, o) => {
    const ratio = aspectValue(aspect, o.width, o.height)
    if (aspect !== null && ratio === null) return g
    return { ...g, aspect, crop: ratio === null ? g.crop : fitAspect(g.crop, o.width, o.height, g.straighten, ratio) }
  })
  editor().commit(L_ASPECT)
}

/** 가로 ↔ 세로 */
export function swapOrientation(): void {
  setGeometry((g, o) => {
    if (g.aspect === null) return { ...g, crop: swapCrop(g.crop, o.width, o.height, g.straighten) }
    const aspect = swapAspect(g.aspect, o.width, o.height)
    const ratio = aspectValue(aspect, o.width, o.height)
    return ratio === null ? g : { ...g, aspect, crop: fitAspect(swapCrop(g.crop, o.width, o.height, g.straighten), o.width, o.height, g.straighten, ratio) }
  })
  editor().commit(L_ASPECT)
}

/** 돌리기 · 뒤집기 · 기울임 · 틀을 모두 처음으로 */
export function resetCrop(): void {
  editor().update((p) => ({ ...p, ...resetGeometry(p.geometry, p.masks) }))
  editor().commit(L_RESET)
}

/** 적용: 도구를 떠난다(끄는 중 값은 스토어가 기록한다) */
export function applyCrop(): void {
  editor().setTool('none')
}

/** 취소: 자르기에 들어올 때의 틀 · 방향으로 돌아가고 도구를 떠난다 */
export function cancelCrop(): void {
  const s = editor()
  const d = s.current()
  const was = snap
  if (d && was && was.docId === d.id && (d.params.geometry !== was.params.geometry || d.params.masks !== was.params.masks)) {
    if (d.dirty) s.commit(L_CROP)
    const now = s.current()
    // 그동안 기하 · 부분 보정 자리만 바뀌었으면 기록을 그 칸으로 되감는다(다시 실행으로 살릴 수 있다)
    const onlyGeometry = !!now && paramsEqual({ ...now.params, geometry: was.params.geometry, masks: was.params.masks }, was.params)
    if (now && onlyGeometry && was.index >= 0 && was.index <= now.historyIndex && now.history[was.index]?.params === was.params) s.jumpTo(was.index)
    else {
      s.update((p) => ({ ...p, geometry: was.params.geometry, masks: was.params.masks }))
      s.commit(L_CANCEL)
    }
  }
  s.setTool('none')
}
