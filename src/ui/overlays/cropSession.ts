// 자르기 한 판 — 패널과 보기 창 틀이 같이 쓰는 동작.
// 들어올 때 값을 기억해 두고, 취소하면 그 값으로 돌아간다.
import { aspectValue, orientedSize, type Size, type Tilt } from '../../core/geometry'
import { paramsEqual } from '../../core/params'
import type { CropRect, EditParams, Geometry } from '../../core/types'
import { editor, sliderSpec, useEditor, type Doc } from '../../state'
import { fitAspect, moveCrop, resetGeometry, resizeCrop, rotateCrop, shrinkInside, swapAspect, swapCrop, type CropHandle } from './cropMath'

const L_CROP = { ko: '자르기', en: 'Crop' }
const L_STRAIGHTEN = { ko: '기울임', en: 'Straighten' }
const L_PERSPECTIVE = { ko: '원근', en: 'Perspective' }
const L_AUTO = { ko: '자동 반듯하게', en: 'Auto upright' }
const L_LEVEL = { ko: '수평 맞추기', en: 'Level' }
const L_GUIDES = { ko: '기준선 맞추기', en: 'Guides' }
const L_ASPECT = { ko: '자르기 비율', en: 'Crop ratio' }
const L_CANCEL = { ko: '자르기 취소', en: 'Cancel crop' }
const L_RESET = { ko: '자르기 처음으로', en: 'Reset crop' }

export const CROP_LABELS = { crop: L_CROP, straighten: L_STRAIGHTEN, perspective: L_PERSPECTIVE, auto: L_AUTO, level: L_LEVEL, guides: L_GUIDES }

interface Snapshot {
  docId: string
  params: EditParams
  /** 그때 기록 칸(끄는 중이었으면 -1) */
  index: number
}

let snap: Snapshot | null = null
// 기울임 · 원근 끌기의 기준 틀: 같은 끌기에서 되돌아오면 틀도 돌아온다
let tiltBase: { crop: CropRect; tilt: Required<Tilt>; out: Geometry } | null = null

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

// 같은 값으로 보는 차(도)
const SAME_DEG = 0.005
const round1 = (v: number): number => Math.round(v * 10) / 10
const round2 = (v: number): number => Math.round(v * 100) / 100
const tiltOf = (g: Geometry): Required<Tilt> => ({ straighten: g.straighten, vertical: g.vertical ?? 0, horizontal: g.horizontal ?? 0 })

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
  setGeometry((g, o) => ({ ...g, crop: moveCrop(start, dx, dy, o.width, o.height, g) }))
}

/** 손잡이 끌기(끄는 중). pt = 손잡이가 갈 곳(기울인 좌표 0..1) */
export function dragResize(start: CropRect, handle: CropHandle, pt: { x: number; y: number }): void {
  setGeometry((g, o) => ({ ...g, crop: resizeCrop(start, handle, pt, o.width, o.height, g, aspectValue(g.aspect, o.width, o.height)) }))
}

/** 끌기 시작 때 부른다: 틀이 그림 밖이면(저장본 등) 먼저 안으로 */
export function startCrop(): CropRect | null {
  const d = editor().current()
  const o = orientedOf(d)
  if (!d || !o) return null
  const g = d.params.geometry
  const safe = shrinkInside(g.crop, o.width, o.height, g)
  if (safe !== g.crop) setGeometry((cur) => ({ ...cur, crop: safe }))
  return safe
}

const clampTo = (path: string, v: number): number => {
  const spec = sliderSpec(path)
  return Math.min(spec.max, Math.max(spec.min, v))
}

// 기울임 · 원근을 바꾸고 틀을 다시 맞춘다: 틀 가운데의 그림 내용 · 비율을 지키고, 넘치면 중심에서 줄인다(구도 유지)
function retilt(pick: (g: Geometry) => Required<Tilt>): void {
  setGeometry((g, o) => {
    if (!tiltBase || tiltBase.out !== g) tiltBase = { crop: shrinkInside(g.crop, o.width, o.height, g), tilt: tiltOf(g), out: g }
    const next = pick(g)
    if (next.straighten === g.straighten && next.vertical === (g.vertical ?? 0) && next.horizontal === (g.horizontal ?? 0)) return g
    const out = { ...g, ...next, crop: rotateCrop(tiltBase.crop, tiltBase.tilt, next, o.width, o.height) }
    tiltBase.out = out
    return out
  })
}

/** 기울임(끄는 중). 놓으면 commitCrop('straighten') */
export function straightenTo(deg: number): void {
  const next = round1(clampTo('geometry.straighten', deg))
  retilt((g) => ({ ...tiltOf(g), straighten: next }))
}

/** 수직 · 수평 원근(끄는 중, 도). 놓으면 commitCrop('perspective'). 틀은 중심 · 비율을 지키며 그림 안으로 줄어든다 */
export function setPerspective(vertical: number, horizontal: number): void {
  // 안 건드린 축은 그대로(돌린 뒤 값은 슬라이더 범위를 넘을 수 있다)
  const pick = (path: string, want: number, cur: number): number => (Math.abs(want - cur) < SAME_DEG ? cur : round2(clampTo(path, want)))
  retilt((g) => {
    const cur = tiltOf(g)
    return { ...cur, vertical: pick('geometry.vertical', vertical, cur.vertical), horizontal: pick('geometry.horizontal', horizontal, cur.horizontal) }
  })
}

/** 기울임 · 원근을 한 번에(자동 · 기준선 풀이 결과). 빠진 값은 그대로. 놓으면 commitCrop('perspective') */
export function setTilt(patch: Partial<Tilt>): void {
  retilt((g) => {
    const cur = tiltOf(g)
    return {
      straighten: patch.straighten === undefined ? cur.straighten : round2(clampTo('geometry.straighten', patch.straighten)),
      vertical: patch.vertical === undefined ? cur.vertical : round2(clampTo('geometry.vertical', patch.vertical)),
      horizontal: patch.horizontal === undefined ? cur.horizontal : round2(clampTo('geometry.horizontal', patch.horizontal)),
    }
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
    return { ...g, aspect, crop: ratio === null ? g.crop : fitAspect(g.crop, o.width, o.height, g, ratio) }
  })
  editor().commit(L_ASPECT)
}

/** 가로 ↔ 세로 */
export function swapOrientation(): void {
  setGeometry((g, o) => {
    if (g.aspect === null) return { ...g, crop: swapCrop(g.crop, o.width, o.height, g) }
    const aspect = swapAspect(g.aspect, o.width, o.height)
    const ratio = aspectValue(aspect, o.width, o.height)
    return ratio === null ? g : { ...g, aspect, crop: fitAspect(swapCrop(g.crop, o.width, o.height, g), o.width, o.height, g, ratio) }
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
