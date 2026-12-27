// 자동 반듯하게 · 기준선 — 자르기 탭의 한 판 상태(편집값에는 안 넣는다).
// 기준선은 원본 좌표로 두어 돌리기 · 뒤집기 · 보정 뒤에도 그림에 붙어 있다. 밖에서는 방향 잡은 그림 좌표로 주고받는다.
import { useMemo } from 'react'
import { create } from 'zustand'
import { UPRIGHT, estimateUpright, solveGuides, uprightAmount, type GuideLine } from '../../auto/upright'
import { orientedSize, orientedToSource, type Pt } from '../../core/geometry'
import type { Geometry } from '../../core/types'
import { editor, modules, useEditor, useValue } from '../../state'
import { t } from '../i18n'
import { commitCrop, setTilt } from './cropSession'

/** 종류마다 그을 수 있는 선 수 */
export const GUIDE_MAX = 4
/** 풀이에 필요한 선 수(세로 · 가로 합쳐) */
export const GUIDE_MIN = 2
/** 자동 풀이에 넣는 그림의 긴 변 */
const UPRIGHT_EDGE = 640
/** 세기 기본값(%) */
export const GUIDE_STRENGTH_DEFAULT = Math.round(UPRIGHT.GUIDE_PERSP_SHARE * 100)
const SAME_DEG = 0.05

type Orient = Pick<Geometry, 'rotate90' | 'flipH' | 'flipV'>

/** 원본 좌표 0..1. kind 도 원본 방향 기준 */
interface StoredGuide extends GuideLine {
  id: number
}

/** 화면에 주는 선: 방향 잡은 그림 좌표 0..1 */
export interface Guide extends GuideLine {
  id: number
}

interface GuideState {
  /** 선 긋는 모드 */
  on: boolean
  stored: StoredGuide[]
  active: number | null
  /** 원근 세기 0..100 */
  strength: number
  /** 자동이 실패해 기준선 단추를 돋보이게 */
  nudge: boolean
}

const EMPTY: GuideState = { on: false, stored: [], active: null, strength: GUIDE_STRENGTH_DEFAULT, nudge: false }

export const useGuideStore = create<GuideState>(() => EMPTY)
let seq = 0

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5)
const swapKind = (k: GuideLine['kind']): GuideLine['kind'] => (k === 'v' ? 'h' : 'v')
const quarter = (o: Orient): boolean => o.rotate90 % 2 !== 0

// 원본 → 방향 잡은 그림: 돌리기 · 뒤집기는 부호 붙은 자리바꿈이라 뒤집은 행렬 = 전치
function sourceToOriented(o: Orient, s: Pt): Pt {
  const p0 = orientedToSource(o, { x: 0, y: 0 })
  const px = orientedToSource(o, { x: 1, y: 0 })
  const py = orientedToSource(o, { x: 0, y: 1 })
  const dx = s.x - p0.x
  const dy = s.y - p0.y
  return { x: (px.x - p0.x) * dx + (px.y - p0.y) * dy, y: (py.x - p0.x) * dx + (py.y - p0.y) * dy }
}

function toStored(o: Orient, g: GuideLine, id: number): StoredGuide {
  const a = orientedToSource(o, { x: clamp01(g.x0), y: clamp01(g.y0) })
  const b = orientedToSource(o, { x: clamp01(g.x1), y: clamp01(g.y1) })
  return { id, x0: a.x, y0: a.y, x1: b.x, y1: b.y, kind: quarter(o) ? swapKind(g.kind) : g.kind }
}

function toOriented(o: Orient, g: StoredGuide): Guide {
  const a = sourceToOriented(o, { x: g.x0, y: g.y0 })
  const b = sourceToOriented(o, { x: g.x1, y: g.y1 })
  return { id: g.id, x0: a.x, y0: a.y, x1: b.x, y1: b.y, kind: quarter(o) ? swapKind(g.kind) : g.kind }
}

const orientNow = (): Orient => editor().current()?.params.geometry ?? { rotate90: 0, flipH: false, flipV: false }

/** 지금 방향으로 본 기준선 */
export function useGuides(): Guide[] {
  const stored = useGuideStore((s) => s.stored)
  const geo = useValue<Geometry>('geometry')
  const { rotate90, flipH, flipV } = geo
  return useMemo(() => stored.map((g) => toOriented({ rotate90, flipH, flipV }, g)), [stored, rotate90, flipH, flipV])
}

export function currentGuides(): Guide[] {
  const o = orientNow()
  return useGuideStore.getState().stored.map((g) => toOriented(o, g))
}

export const guideCount = (guides: readonly GuideLine[], kind: GuideLine['kind']): number => guides.filter((g) => g.kind === kind).length

export function setGuideMode(on: boolean): void {
  useGuideStore.setState(on ? { on, nudge: false } : { on, active: null })
}

export function selectGuide(id: number | null): void {
  if (useGuideStore.getState().active !== id) useGuideStore.setState({ active: id })
}

/** 새 선(방향 잡은 그림 좌표). 그 종류가 가득 찼으면 알리고 null */
export function addGuide(line: GuideLine): number | null {
  const o = orientNow()
  if (guideCount(currentGuides(), line.kind) >= GUIDE_MAX) {
    editor().toast(line.kind === 'v' ? t('세로선은 4개까지 그을 수 있어요.', 'You can draw up to 4 vertical guides.') : t('가로선은 4개까지 그을 수 있어요.', 'You can draw up to 4 horizontal guides.'), 'info')
    return null
  }
  const id = ++seq
  // 새 선은 고르지 않는다: 끝점 잡는 자리가 바로 옆에 긋는 다음 선을 가로채지 않게
  useGuideStore.setState((s) => ({ stored: [...s.stored, toStored(o, line, id)], active: null }))
  return id
}

/** 선 고치기(끄는 중). 풀이는 놓을 때 applyGuides */
export function updateGuide(id: number, line: GuideLine): void {
  const o = orientNow()
  useGuideStore.setState((s) => ({ stored: s.stored.map((g) => (g.id === id ? toStored(o, line, id) : g)) }))
}

export function removeGuide(id: number): void {
  useGuideStore.setState((s) => ({ stored: s.stored.filter((g) => g.id !== id), active: s.active === id ? null : s.active }))
  applyGuides()
}

export function clearGuides(): void {
  if (useGuideStore.getState().stored.length > 0) useGuideStore.setState({ stored: [], active: null })
}

function sizeNow(): { width: number; height: number } | null {
  const d = editor().current()
  return d && d.width > 0 ? orientedSize(d.params.geometry, d.width, d.height) : null
}

/** 기준선으로 풀어 넣는다. 선이 모자라면 그대로 둔다. commit = 기록 한 칸 */
export function applyGuides(commit = true): boolean {
  const size = sizeNow()
  const guides = currentGuides()
  if (!size || guides.length < GUIDE_MIN) return false
  const solve = solveGuides(
    guides.map(({ x0, y0, x1, y1, kind }) => ({ x0, y0, x1, y1, kind })),
    size,
  )
  if (!solve.ok) {
    if (commit) editor().toast(t('이 선으로는 맞추지 못했어요. 선을 더 길게 그어 주세요.', 'Could not align with these guides. Try longer lines.'), 'info')
    return false
  }
  const doc = editor().current()
  // 지금 기록 칸
  const before = doc?.history[doc.historyIndex]?.params
  setTilt(uprightAmount(solve, 'guides', useGuideStore.getState().strength / 100))
  if (commit) {
    commitCrop('guides')
    remember(before)
  }
  return true
}

// 기록 칸(편집값 객체)마다 그때의 선 · 세기 — 실행 취소 · 다시 실행 때 선도 같이 돌아간다
interface GuideSnap {
  stored: StoredGuide[]
  strength: number
}
const snaps = new WeakMap<object, GuideSnap>()
// 마지막으로 푼 때의 선
let solved: GuideSnap = { stored: [], strength: GUIDE_STRENGTH_DEFAULT }

function remember(before: object | undefined): void {
  const now = editor().current()?.params
  const g = useGuideStore.getState()
  if (before && before !== now && !snaps.has(before)) snaps.set(before, solved)
  solved = { stored: g.stored, strength: g.strength }
  if (now) snaps.set(now, solved)
}

useEditor.subscribe(
  (s) => s.current()?.params,
  (params) => {
    const snap = params ? snaps.get(params) : undefined
    const g = useGuideStore.getState()
    if (!snap || editor().tool !== 'crop' || (g.stored === snap.stored && g.strength === snap.strength)) return
    solved = snap
    useGuideStore.setState({ stored: snap.stored, strength: snap.strength, active: null })
  },
)

/** 세기(끄는 중은 commit: false) */
export function setGuideStrength(v: number, commit = false): void {
  useGuideStore.setState({ strength: Math.min(100, Math.max(0, Math.round(v))) })
  applyGuides(commit)
}

/** 자동 반듯하게('auto' = 기울기 위주) · 수평만('level'). 선을 못 찾으면 알리고 false */
export function autoUpright(mode: 'auto' | 'level'): boolean {
  const s = editor()
  const d = s.current()
  const r = s.getRenderer()
  if (!d || !r || d.width === 0) return false
  // 방향만 잡은 그림(자르기 · 기울임 · 원근 없음)
  const base = s.exportParams()
  const flat = { ...base, geometry: { ...base.geometry, straighten: 0, vertical: 0, horizontal: 0, crop: { x: 0, y: 0, w: 1, h: 1 }, aspect: null }, effects: { ...base.effects, grain: 0 } }
  const img = r.renderThumb(modules.resolveParams(flat, { linearSource: d.linearSource }), UPRIGHT_EDGE)
  const solve = estimateUpright({ width: img.width, height: img.height, data: img.data, channels: 4 })
  if (!solve.ok) {
    useGuideStore.setState({ nudge: true })
    s.toast(t('선을 찾지 못했어요. 기준선을 그어 주세요.', 'No lines found. Draw guides instead.'), 'info', { label: t('기준선 긋기', 'Draw guides'), run: () => setGuideMode(true) })
    return false
  }
  const next = uprightAmount(solve, mode)
  const g = d.params.geometry
  const same = Math.abs(next.straighten - g.straighten) < SAME_DEG && Math.abs(next.vertical - (g.vertical ?? 0)) < SAME_DEG && Math.abs(next.horizontal - (g.horizontal ?? 0)) < SAME_DEG
  if (same) {
    s.toast(t('이미 반듯해요.', 'Already straight.'), 'info')
    return true
  }
  setTilt(next)
  commitCrop(mode)
  return true
}

// 자르기를 떠나거나 사진이 바뀌면 판을 비운다
useEditor.subscribe(
  (s) => `${s.tool}|${s.currentId ?? ''}`,
  () => {
    solved = { stored: [], strength: GUIDE_STRENGTH_DEFAULT }
    useGuideStore.setState(EMPTY)
  },
)
