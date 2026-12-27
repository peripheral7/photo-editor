// 색 바퀴: 끌어서 색상(각도) · 채도(반지름). 두 번 누르면 처음으로, 화살표로 미세 이동
import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { clamp } from '../../../core/color'
import { getAt } from '../../../core/params'
import type { GradeWheel } from '../../../core/types'
import { editor, useValue } from '../../../state'
import { t } from '../../i18n'
import { useHasDoc } from './common'

const ZERO: GradeWheel = { h: 0, s: 0, l: 0 }
const DRAG_PX = 3
const DOUBLE_MS = 400
const KEY_STEP = 0.01
const KEY_STEP_BIG = 0.05
const KEY_COMMIT_DELAY = 350
const DEG = Math.PI / 180

interface Vec {
  x: number
  y: number
}

// 색상 0 = 오른쪽, 반시계로 커진다. 반지름 1 = 채도 100
const toVec = (w: GradeWheel): Vec => ({ x: (Math.cos(w.h * DEG) * w.s) / 100, y: (Math.sin(w.h * DEG) * w.s) / 100 })

interface Drag {
  pointer: number
  startX: number
  startY: number
  /** 누를 때 손잡이 자리 · 누른 자리(바퀴 단위) */
  from: Vec
  start: Vec
  h0: number
  s0: number
  /** 터치: 누른 자리로 뛰지 않고 움직인 만큼만 */
  relative: boolean
  moved: boolean
  changed: boolean
}

export interface ColorWheelProps {
  /** 'grading.shadows' 같은 GradeWheel 경로 */
  path: string
  label: string
  size?: 's' | 'l'
}

export function ColorWheel({ path, label, size = 's' }: ColorWheelProps) {
  const w = useValue<GradeWheel | undefined>(path) ?? ZERO
  const hasDoc = useHasDoc()
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const lastTap = useRef(0)
  const keyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const read = (): GradeWheel => {
    const v = getAt(editor().current()?.params, path)
    return v && typeof v === 'object' ? (v as GradeWheel) : ZERO
  }

  const write = (h: number, s: number): boolean => {
    const cur = read()
    const ns = clamp(Math.round(s), 0, 100)
    const nh = ns === 0 ? cur.h : ((Math.round(h) % 360) + 360) % 360
    if (cur.h === nh && cur.s === ns) return false
    editor().setValue(path, { ...cur, h: nh, s: ns })
    return true
  }

  const commit = (): void => {
    if (keyTimer.current) clearTimeout(keyTimer.current)
    keyTimer.current = null
    editor().commit(label)
  }

  // 떠날 때 미뤄 둔 기록
  const labelRef = useRef(label)
  labelRef.current = label
  useEffect(
    () => () => {
      if (keyTimer.current) {
        clearTimeout(keyTimer.current)
        editor().commit(labelRef.current)
      }
    },
    [],
  )

  const reset = (): void => {
    const cur = read()
    if (cur.h !== 0 || cur.s !== 0) editor().setValue(path, { ...cur, h: 0, s: 0 })
    if (keyTimer.current) clearTimeout(keyTimer.current)
    keyTimer.current = null
    editor().commit(t(`${label} 처음으로`, `Reset ${label}`))
  }

  const unit = (e: { clientX: number; clientY: number }): Vec => {
    const r = ref.current?.getBoundingClientRect()
    if (!r || r.width === 0) return { x: 0, y: 0 }
    const R = r.width / 2
    return { x: (e.clientX - r.left - R) / R, y: (r.top + R - e.clientY) / R }
  }

  // Shift = 채도만, Ctrl/⌘ = 색상만
  const apply = (v: Vec, d: Drag, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): void => {
    let s = Math.min(1, Math.hypot(v.x, v.y)) * 100
    let h = Math.atan2(v.y, v.x) / DEG
    if (e.shiftKey && d.s0 > 0) h = d.h0
    else if ((e.ctrlKey || e.metaKey) && d.s0 > 0) s = d.s0
    if (write(h, s)) d.changed = true
  }

  const onDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!hasDoc || e.button !== 0 || drag.current) return
    const cur = read()
    const d: Drag = {
      pointer: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      from: toVec(cur),
      start: unit(e),
      h0: cur.h,
      s0: cur.s,
      relative: e.pointerType === 'touch',
      moved: false,
      changed: false,
    }
    drag.current = d
    e.currentTarget.setPointerCapture(e.pointerId)
    e.currentTarget.focus({ preventScroll: true })
    if (!d.relative) apply(d.start, d, e)
  }

  const onMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const d = drag.current
    if (!d || d.pointer !== e.pointerId) return
    if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < DRAG_PX) return
    d.moved = true
    const u = unit(e)
    apply(d.relative ? { x: d.from.x + u.x - d.start.x, y: d.from.y + u.y - d.start.y } : u, d, e)
  }

  const end = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const d = drag.current
    if (!d || d.pointer !== e.pointerId) return
    drag.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    if (d.moved) {
      lastTap.current = 0
      if (d.changed) commit()
      return
    }
    const now = performance.now()
    if (now - lastTap.current < DOUBLE_MS) {
      lastTap.current = 0
      reset()
      return
    }
    lastTap.current = now
    if (d.changed) commit()
  }

  const onKey = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (!hasDoc) return
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      reset()
      return
    }
    const step = e.shiftKey ? KEY_STEP_BIG : KEY_STEP
    const dx = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0
    const dy = e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0
    if (dx === 0 && dy === 0) return
    e.preventDefault()
    const v = toVec(read())
    const x = v.x + dx
    const y = v.y + dy
    write(Math.atan2(y, x) / DEG, Math.min(1, Math.hypot(x, y)) * 100)
    if (keyTimer.current) clearTimeout(keyTimer.current)
    keyTimer.current = setTimeout(commit, KEY_COMMIT_DELAY)
  }

  const v = toVec(w)
  const handle = { left: `${50 + v.x * 50}%`, top: `${50 - v.y * 50}%`, background: `hsl(${w.h} ${Math.round(w.s * 0.75)}% 50%)` } as CSSProperties

  return (
    <div
      ref={ref}
      className="wheel"
      data-size={size}
      data-changed={w.s > 0 || undefined}
      role="slider"
      tabIndex={hasDoc ? 0 : -1}
      aria-label={label}
      aria-roledescription={t('색 바퀴', 'color wheel')}
      aria-disabled={!hasDoc || undefined}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={w.s}
      aria-valuetext={t(`색상 ${w.h}도, 채도 ${w.s}`, `Hue ${w.h}°, saturation ${w.s}`)}
      aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Delete"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onKeyDown={onKey}
    >
      <span className="wheel-handle" style={handle} />
    </div>
  )
}
