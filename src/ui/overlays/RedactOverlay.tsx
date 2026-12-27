// 가릴 곳 표시 — 「부분」 탭의 「가리기」 칸일 때 보기 창의 .viewport-overlay 안에 놓인다. props 없음.
//
// 그리기 켬: 빈 곳을 끌면 새 네모. 네모 안이나 번호표를 끌면 옮기고, 고른 네모는 귀 · 변의 손잡이로 크기를 바꾼다(Delete = 지우기).
// 화면에서 작은 네모는 변 손잡이를 감춘다(손잡이가 네모를 덮지 않게) — 옮기기는 번호표로.
// 좌표는 방향 잡은 그림 0..1(viewMath). 끄는 동안 redact.update, 놓으면 commit.
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import type { Pt } from '../../core/geometry'
import type { RedactItem } from '../../core/types'
import { useValue } from '../../state'
import { fitBox, redact, useRedact } from '../../redact/session'
import { t } from '../i18n'
import { currentViewMap, useViewMap, type ViewMap } from '../viewMath'
import { ARROWS, isTyping } from './keys'
import '../../styles/mask.css'
import '../../styles/redact.css'

/** 이보다 작게 끌면 네모로 치지 않는다(CSS 화소) */
const MIN_DRAG = 6
/** 변이 이보다 짧으면(CSS 화소) 그 변의 가운데 손잡이를 감춘다 */
const EDGE_GRIP_MIN = 72
const L_MOVE = { ko: '가릴 곳 옮기기', en: 'Move cover' }
const L_SIZE = { ko: '가릴 곳 크기', en: 'Resize cover' }

type Rect = { x: number; y: number; w: number; h: number }

const fmt = (p: Pt): string => `${p.x.toFixed(1)},${p.y.toFixed(1)}`

const corners = (r: Rect, map: ViewMap): Pt[] =>
  [
    { x: r.x, y: r.y },
    { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.h },
    { x: r.x, y: r.y + r.h },
  ].map((p) => map.orientedToScreen(p))

/** 손잡이 8곳: 네모 안 자리(0 · 0.5 · 1) */
const GRIPS: { key: string; u: number; v: number }[] = [
  { key: 'nw', u: 0, v: 0 },
  { key: 'n', u: 0.5, v: 0 },
  { key: 'ne', u: 1, v: 0 },
  { key: 'e', u: 1, v: 0.5 },
  { key: 'se', u: 1, v: 1 },
  { key: 's', u: 0.5, v: 1 },
  { key: 'sw', u: 0, v: 1 },
  { key: 'w', u: 0, v: 0.5 },
]

interface Grab {
  id: number
  /** 잡은 곳(방향 잡은 그림) */
  from: Pt
  start: Rect
  moved: boolean
}

function useDrag(item: RedactItem, apply: (start: Rect, d: Pt) => Rect, label: { ko: string; en: string }) {
  const grab = useRef<Grab | null>(null)
  const onPointerDown = (e: ReactPointerEvent<Element>): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.stopPropagation()
    redact.setActive(item.id)
    const map = currentViewMap()
    e.currentTarget.setPointerCapture(e.pointerId)
    grab.current = { id: e.pointerId, from: map.screenToOriented(map.fromClient(e)), start: { x: item.x, y: item.y, w: item.w, h: item.h }, moved: false }
  }
  const onPointerMove = (e: ReactPointerEvent<Element>): void => {
    const g = grab.current
    if (!g || g.id !== e.pointerId) return
    const map = currentViewMap()
    const p = map.screenToOriented(map.fromClient(e))
    if (!g.moved) {
      g.moved = true
      redact.setDrag(item.id)
    }
    redact.update(item.id, apply(g.start, { x: p.x - g.from.x, y: p.y - g.from.y }))
  }
  const onPointerUp = (e: ReactPointerEvent<Element>): void => {
    const g = grab.current
    if (!g || g.id !== e.pointerId) return
    grab.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    if (!g.moved) return
    redact.update(item.id, {}, { commit: true, label })
    redact.setDrag(null)
  }
  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp }
}

const moveBy = (s: Rect, d: Pt): Rect => ({ ...s, x: Math.min(1 - s.w, Math.max(0, s.x + d.x)), y: Math.min(1 - s.h, Math.max(0, s.y + d.y)) })

const sizeBy =
  (u: number, v: number) =>
  (s: Rect, d: Pt): Rect => {
    let x0 = s.x
    let y0 = s.y
    let x1 = s.x + s.w
    let y1 = s.y + s.h
    if (u === 0) x0 += d.x
    if (u === 1) x1 += d.x
    if (v === 0) y0 += d.y
    if (v === 1) y1 += d.y
    return fitBox({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 })
  }

function Grip({ item, name, u, v, map }: { item: RedactItem; name: string; u: number; v: number; map: ViewMap }) {
  const drag = useDrag(item, sizeBy(u, v), L_SIZE)
  const at = map.orientedToScreen({ x: item.x + item.w * u, y: item.y + item.h * v })
  const onKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>): void => {
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      redact.remove(item.id)
    }
  }
  return <button type="button" className="mask-handle" data-kind="size" style={{ left: at.x, top: at.y }} aria-label={t(`${name} 크기`, `Resize ${name}`)} onKeyDown={onKeyDown} {...drag} />
}

function BoxMark({ item, index, map, active, marks }: { item: RedactItem; index: number; map: ViewMap; active: boolean; marks: boolean }) {
  const drag = useDrag(item, moveBy, L_MOVE)
  const tagDrag = useDrag(item, moveBy, L_MOVE)
  const pts = corners(item, map)
  const wide = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) >= EDGE_GRIP_MIN
  const tall = Math.hypot(pts[3].x - pts[0].x, pts[3].y - pts[0].y) >= EDGE_GRIP_MIN
  const name = t(`가릴 곳 ${index + 1}`, `Cover ${index + 1}`)
  const tag = pts.reduce((a, b) => (b.y < a.y - 0.5 || (Math.abs(b.y - a.y) <= 0.5 && b.x < a.x) ? b : a))
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  const onKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>): void => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      redact.remove(item.id)
      return
    }
    const dir = ARROWS[e.key]
    if (!dir) return
    e.preventDefault()
    const step = (e.shiftKey ? 10 : 1) / Math.max(1, map.pxPerPixel)
    redact.update(item.id, moveBy(item, { x: (dir.x * step) / map.oriented.width, y: (dir.y * step) / map.oriented.height }))
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => redact.update(item.id, {}, { commit: true, label: L_MOVE }), 400)
  }
  return (
    <>
      <svg className="redact-shape" width={map.box.width} height={map.box.height} aria-hidden="true">
        <polygon className="redact-edge" points={pts.map(fmt).join(' ')} />
        <polygon className="redact-line" data-current={active || undefined} data-off={!item.on || undefined} data-marks={marks || undefined} points={pts.map(fmt).join(' ')} {...drag} />
      </svg>
      <button
        type="button"
        className="redact-tag num"
        data-current={active || undefined}
        data-off={!item.on || undefined}
        style={{ left: tag.x, top: tag.y }}
        aria-label={t(`${name} 고르기`, `Select ${name}`)}
        aria-pressed={active}
        onClick={() => redact.setActive(item.id)}
        onKeyDown={onKeyDown}
        {...tagDrag}
      >
        {index + 1}
      </button>
      {active && GRIPS.filter((g) => (g.u !== 0.5 || wide) && (g.v !== 0.5 || tall)).map((g) => <Grip key={g.key} item={item} name={name} u={g.u} v={g.v} map={map} />)}
    </>
  )
}

export function RedactOverlay() {
  const items = useValue<RedactItem[] | undefined>('redact') ?? []
  const activeId = useRedact((s) => s.activeId)
  const drawing = useRedact((s) => s.drawing)
  const marks = useRedact((s) => s.marksOnly)
  const map = useViewMap()
  const [draft, setDraft] = useState<{ a: Pt; b: Pt } | null>(null)
  const pen = useRef<{ id: number; a: Pt } | null>(null)

  // Esc = 그리기 끝, Delete = 고른 것 지우기
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return
      const st = useRedact.getState()
      if (e.key === 'Escape' && st.drawing) {
        e.preventDefault()
        e.stopPropagation()
        redact.setDrawing(false)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if ((e.pointerType === 'mouse' && e.button !== 0) || pen.current) return
    const a = currentViewMap().fromClient(e)
    e.currentTarget.setPointerCapture(e.pointerId)
    pen.current = { id: e.pointerId, a }
    setDraft({ a, b: a })
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const p = pen.current
    if (!p || p.id !== e.pointerId) return
    setDraft({ a: p.a, b: currentViewMap().fromClient(e) })
  }
  const finish = (e: ReactPointerEvent<HTMLDivElement>, keep: boolean): void => {
    const p = pen.current
    if (!p || p.id !== e.pointerId) return
    pen.current = null
    setDraft(null)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    const m = currentViewMap()
    const b = m.fromClient(e)
    if (!keep || Math.abs(b.x - p.a.x) < MIN_DRAG || Math.abs(b.y - p.a.y) < MIN_DRAG) return
    // 화면에서 끈 네모의 네 귀를 그림 좌표로 옮겨 둘러싼다(기울임 · 원근이 있어도 덮이게)
    const qs = [p.a, { x: b.x, y: p.a.y }, b, { x: p.a.x, y: b.y }].map((q) => m.screenToOriented(q))
    const xs = qs.map((q) => q.x)
    const ys = qs.map((q) => q.y)
    const x0 = Math.min(...xs)
    const y0 = Math.min(...ys)
    const x1 = Math.max(...xs)
    const y1 = Math.max(...ys)
    if (x1 <= 0 || y1 <= 0 || x0 >= 1 || y0 >= 1) return
    redact.add({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 })
  }

  return (
    <div className="mask-layer redact-layer">
      {drawing && <div className="redact-draw" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={(e) => finish(e, true)} onPointerCancel={(e) => finish(e, false)} />}
      {items.map((item, i) => (
        <BoxMark key={item.id} item={item} index={i} map={map} active={item.id === activeId} marks={marks} />
      ))}
      {draft && (
        <div
          className="redact-draft"
          style={{ left: Math.min(draft.a.x, draft.b.x), top: Math.min(draft.a.y, draft.b.y), width: Math.abs(draft.b.x - draft.a.x), height: Math.abs(draft.b.y - draft.a.y) }}
        />
      )}
    </div>
  )
}
