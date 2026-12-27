// 자르기 틀 — 도구가 'crop' 일 때 보기 창의 .viewport-overlay 안에 놓인다. props 없음.
//
// 손잡이(귀 4 · 변 4)를 끌어 크기, 안쪽을 끌어 이동, 틀 밖을 끌어 기울임. 끄는 동안 update, 놓으면 commit.
// 두 손가락 = 확대 · 이동, Space + 끌기 · 가운데 단추 = 이동(이 부품이 창을 덮어서 보기 창 손짓을 대신 넘긴다).
// 키: Enter 적용 · Esc 취소 · 화살표 1화소(Shift 10) 이동 · Alt + 화살표 크기.
// 좌표는 viewMath 의 변환만 쓴다 — 자르기 도구에서는 화면용 기하가 그림 전체라 틀(CropRect)은 tilted 좌표로 그대로 놓인다.
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { outputSize, type Pt } from '../../core/geometry'
import type { CropRect, Geometry } from '../../core/types'
import { editor, useSourceSize, useValue } from '../../state'
import { fmtNum, t } from '../i18n'
import { currentViewMap, useViewMap } from '../viewMath'
import type { CropHandle } from './cropMath'
import { applyCrop, cancelCrop, commitCrop, dragMove, dragResize, startCrop, straightenTo } from './cropSession'
import { ARROWS, isTyping, usesArrows, usesEnter } from './keys'
import '../../styles/crop.css'

/** 손잡이 잡는 자리(CSS 화소) */
const HIT = 44
/** 보이는 표시 길이 */
const MARK = 18
/** 이보다 작은 틀은 변 표시를 숨긴다 */
const SMALL = 64
const KEY_COMMIT_DELAY = 400
const HANDLES: CropHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

type Drag =
  | { kind: 'move'; id: number; from: Pt; crop: CropRect }
  | { kind: 'resize'; id: number; handle: CropHandle; offset: Pt; crop: CropRect }
  | { kind: 'rotate'; id: number; last: number; total: number; deg0: number }
  | { kind: 'pan'; id: number; last: Pt }
  | { kind: 'pinch'; dist: number; cx: number; cy: number }

const handlePoint = (c: CropRect, h: CropHandle): Pt => ({
  x: h.includes('w') ? c.x : h.includes('e') ? c.x + c.w : c.x + c.w / 2,
  y: h.includes('n') ? c.y : h.includes('s') ? c.y + c.h : c.y + c.h / 2,
})

const wrap180 = (deg: number): number => ((((deg + 180) % 360) + 360) % 360) - 180

export function CropOverlay() {
  const geo = useValue<Geometry>('geometry')
  const map = useViewMap()
  const src = useSourceSize()
  const [mode, setMode] = useState<Drag['kind'] | null>(null)
  const [space, setSpace] = useState(false)
  const pointers = useRef(new Map<number, Pt>())
  const drag = useRef<Drag | null>(null)
  const spaceRef = useRef(false)

  // 키: 적용 · 취소 · 미세 이동. 앱 단축키보다 먼저 받는다
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const flush = (): void => {
      if (!timer) return
      clearTimeout(timer)
      timer = null
      commitCrop()
    }
    const holdSpace = (on: boolean): void => {
      spaceRef.current = on
      setSpace(on)
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      const s = editor()
      if (s.dialog || s.tool !== 'crop' || e.metaKey || e.ctrlKey) return
      if (e.key === 'Escape') {
        if (isTyping(e.target)) return
        e.preventDefault()
        flush()
        cancelCrop()
        return
      }
      if (e.key === 'Enter') {
        const el = e.target
        if (usesEnter(el) && !(el instanceof HTMLElement && el.closest('[data-crop-enter]'))) return
        e.preventDefault()
        flush()
        applyCrop()
        return
      }
      if (e.key === ' ') {
        if (usesEnter(e.target)) return
        e.preventDefault()
        if (!e.repeat) holdSpace(true)
        return
      }
      const dir = ARROWS[e.key]
      if (!dir || usesArrows(e.target) || drag.current) return
      e.preventDefault()
      const start = startCrop()
      if (!start) return
      const m = currentViewMap()
      const step = e.shiftKey ? 10 : 1
      const dx = (dir.x * step * m.geometry.crop.w) / Math.max(1, m.imageRect.width)
      const dy = (dir.y * step * m.geometry.crop.h) / Math.max(1, m.imageRect.height)
      if (e.altKey) {
        const handle: CropHandle = dir.x !== 0 ? 'e' : 's'
        const p = handlePoint(start, handle)
        dragResize(start, handle, { x: p.x + dx, y: p.y + dy })
      } else dragMove(start, dx, dy)
      if (timer) clearTimeout(timer)
      timer = setTimeout(flush, KEY_COMMIT_DELAY)
    }
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.key === ' ') holdSpace(false)
    }
    const onBlur = (): void => holdSpace(false)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('blur', onBlur)
    return () => {
      flush()
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  const begin = (d: Drag | null): void => {
    drag.current = d
    setMode(d ? d.kind : null)
  }

  const finish = (): void => {
    const d = drag.current
    begin(null)
    if (!d) return
    if (d.kind === 'rotate') commitCrop('straighten')
    else if (d.kind === 'move' || d.kind === 'resize') commitCrop()
  }

  const pinchState = (): { dist: number; cx: number; cy: number } => {
    const [a, b] = [...pointers.current.values()]
    return { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }
  }

  // 그림 한가운데에서 본 포인터 방향(도, 시계 방향이 +)
  const angleAt = (p: Pt): number => {
    const c = currentViewMap().tiltedToScreen({ x: 0.5, y: 0.5 })
    return (Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return
    const m = currentViewMap()
    const p = m.fromClient(e)
    e.currentTarget.setPointerCapture(e.pointerId)
    pointers.current.set(e.pointerId, p)
    if (pointers.current.size === 2) {
      finish()
      begin({ kind: 'pinch', ...pinchState() })
      return
    }
    if (pointers.current.size > 2) return
    if (e.button === 1 || spaceRef.current) {
      e.preventDefault()
      begin({ kind: 'pan', id: e.pointerId, last: p })
      return
    }
    const zone = e.target instanceof Element ? (e.target.closest<HTMLElement>('[data-zone]')?.dataset.zone ?? null) : null
    const crop = startCrop()
    if (!crop) return
    const at = m.screenToTilted(p)
    if (zone === 'move') begin({ kind: 'move', id: e.pointerId, from: at, crop })
    else if (zone) {
      const handle = zone as CropHandle
      const hp = handlePoint(crop, handle)
      begin({ kind: 'resize', id: e.pointerId, handle, offset: { x: hp.x - at.x, y: hp.y - at.y }, crop })
    } else begin({ kind: 'rotate', id: e.pointerId, last: angleAt(p), total: 0, deg0: m.geometry.straighten })
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!pointers.current.has(e.pointerId)) return
    const m = currentViewMap()
    const p = m.fromClient(e)
    pointers.current.set(e.pointerId, p)
    const d = drag.current
    if (!d) return
    if (d.kind === 'pinch') {
      if (pointers.current.size !== 2) return
      const next = pinchState()
      editor().zoomBy(next.dist / d.dist, { x: next.cx, y: next.cy })
      editor().panBy(next.cx - d.cx, next.cy - d.cy)
      drag.current = { kind: 'pinch', ...next }
      return
    }
    if (d.id !== e.pointerId) return
    if (d.kind === 'pan') {
      editor().panBy(p.x - d.last.x, p.y - d.last.y)
      d.last = p
      return
    }
    if (d.kind === 'rotate') {
      const now = angleAt(p)
      d.total += wrap180(now - d.last)
      d.last = now
      const deg = d.deg0 + d.total
      straightenTo(e.shiftKey ? Math.round(deg) : deg)
      return
    }
    const at = m.screenToTilted(p)
    if (d.kind === 'move') dragMove(d.crop, at.x - d.from.x, at.y - d.from.y)
    else dragResize(d.crop, d.handle, { x: at.x + d.offset.x, y: at.y + d.offset.y })
  }

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!pointers.current.delete(e.pointerId)) return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    const d = drag.current
    if (!d) return
    if (d.kind === 'pinch' ? pointers.current.size < 2 : d.id === e.pointerId) finish()
  }

  const { crop } = geo
  const a = map.tiltedToScreen({ x: crop.x, y: crop.y })
  const b = map.tiltedToScreen({ x: crop.x + crop.w, y: crop.y + crop.h })
  const bw = Math.max(1, b.x - a.x)
  const bh = Math.max(1, b.y - a.y)
  // 틀이 작으면 잡는 자리를 밖으로 밀어 안쪽(옮기기)을 남긴다
  const ix = Math.min(HIT / 2, bw / 4)
  const iy = Math.min(HIT / 2, bh / 4)
  const vw = map.box.width
  const vh = map.box.height
  const out = outputSize(geo, Math.max(1, src.width), Math.max(1, src.height))
  const chipBelow = b.y + 34 < vh
  const boxStyle = {
    left: a.x,
    top: a.y,
    width: bw,
    height: bh,
    '--ix': `${ix}px`,
    '--iy': `${iy}px`,
    '--ox': `${HIT - ix}px`,
    '--oy': `${HIT - iy}px`,
    '--mx': `${Math.min(MARK, bw * 0.3)}px`,
    '--my': `${Math.min(MARK, bh * 0.3)}px`,
  } as CSSProperties

  return (
    <div
      className="crop"
      data-mode={mode ?? undefined}
      data-space={space || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <svg className="crop-shade" width={vw} height={vh} aria-hidden="true">
        <path fillRule="evenodd" d={`M0 0H${vw}V${vh}H0ZM${a.x} ${a.y}H${b.x}V${b.y}H${a.x}Z`} />
      </svg>
      <div className="crop-box" style={boxStyle} data-zone="move" data-small={bw < SMALL || bh < SMALL || undefined} role="group" aria-label={t('자르기 틀', 'Crop frame')}>
        <div className="crop-grid" aria-hidden="true" />
        {HANDLES.map((h) => (
          <div key={h} className="crop-handle" data-zone={h} aria-hidden="true" />
        ))}
      </div>
      <p className="viewport-chip crop-chip num" style={{ left: Math.min(vw - 8, Math.max(8, (a.x + b.x) / 2)), top: chipBelow ? b.y + 10 : b.y - 30 }} aria-hidden="true">
        {mode === 'rotate' ? `${fmtNum(geo.straighten, 1)}°` : `${out.width} × ${out.height}`}
      </p>
    </div>
  )
}
