// 점 곡선 편집기: 눌러 점 더하기 · 끌기 · 두 번 눌러/밖으로 끌어 지우기 · 화살표로 미세 이동
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { clamp, curveLut } from '../../../core/color'
import { IDENTITY_CURVE } from '../../../core/defaults'
import type { CurvePoint } from '../../../core/types'
import { editor, useEditor, useValue } from '../../../state'
import { t } from '../../i18n'
import { IconButton } from '../../kit'
import { useHasDoc } from './common'

export type CurveChannel = 'rgb' | 'r' | 'g' | 'b'

/** 이웃 점과 띄우는 가장 작은 가로 간격 */
const MIN_GAP = 0.02
const MAX_POINTS = 16
/** 화살표 한 번 = 8비트 한 칸 */
const KEY_STEP = 1 / 255
const KEY_STEP_BIG = 10 / 255
const KEY_COMMIT_DELAY = 350
/** 틀 밖으로 이만큼(화소) 끌면 지운다 */
const REMOVE_PX = 28
/** 이만큼(화소) 움직여야 끌기로 친다 */
const DRAG_PX = 3
const DOUBLE_MS = 400
const SAMPLES = 129
const LEVELS = 255

const round = (v: number): number => Math.round(v * 10000) / 10000
const level = (v: number): number => Math.round(v * LEVELS)

const CHANNEL_NAME: Record<CurveChannel, [string, string]> = {
  rgb: ['전체 곡선', 'RGB curve'],
  r: ['빨강 곡선', 'Red curve'],
  g: ['초록 곡선', 'Green curve'],
  b: ['파랑 곡선', 'Blue curve'],
}

function linePath(points: CurvePoint[]): string {
  const lut = curveLut(points, SAMPLES)
  let d = ''
  for (let i = 0; i < SAMPLES; i++) d += `${i === 0 ? 'M' : 'L'}${((i / (SAMPLES - 1)) * 100).toFixed(2)} ${((1 - lut[i]) * 100).toFixed(2)}`
  return d
}

/** 뒤에 깔리는 히스토그램(지금 결과) — 따로 다시 그린다 */
function CurveHistogram({ channel }: { channel: CurveChannel }) {
  const hist = useEditor((s) => s.histogram)
  if (!hist || hist.total === 0) return null
  const bins = channel === 'rgb' ? hist.l : hist[channel]
  let peak = 1
  for (let i = 2; i < 254; i++) peak = Math.max(peak, bins[i])
  let d = 'M0 100'
  for (let i = 0; i < 256; i++) d += `L${((i / 255) * 100).toFixed(2)} ${(100 - Math.min(1, Math.sqrt(bins[i] / peak)) * 96).toFixed(2)}`
  d += 'L100 100Z'
  return <path className="curve-hist" d={d} />
}

function LevelField({ label, value, disabled, onCommit }: { label: string; value: number | null; disabled: boolean; onCommit: (v: number) => void }) {
  const [text, setText] = useState<string | null>(null)
  const accept = (): void => {
    if (text === null) return
    const n = Number(text.replace(/[^\d.]/g, ''))
    setText(null)
    if (text.trim() !== '' && Number.isFinite(n)) onCommit(clamp(n, 0, LEVELS) / LEVELS)
  }
  return (
    <label className="curve-field">
      <span className="curve-field-label">{label}</span>
      <input
        className="adj-num num"
        type="text"
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        value={text ?? (value === null ? '' : String(level(value)))}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setText(e.currentTarget.value)}
        onBlur={accept}
        onKeyDown={(e) => {
          if (e.key === 'Enter') accept()
          else if (e.key === 'Escape') setText(null)
        }}
      />
    </label>
  )
}

interface Drag {
  pointer: number
  index: number
  startX: number
  startY: number
  moved: boolean
  /** 새로 더한 점(안 움직여도 기록) */
  added: boolean
}

export function CurveEditor({ channel }: { channel: CurveChannel }) {
  const path = `curve.${channel}`
  const points = useValue<CurvePoint[] | undefined>(path) ?? IDENTITY_CURVE
  const hasDoc = useHasDoc()
  const plotRef = useRef<HTMLDivElement>(null)
  const [picked, setPicked] = useState<number | null>(null)
  const [removing, setRemoving] = useState(false)
  const drag = useRef<Drag | null>(null)
  const lastTap = useRef<{ index: number; time: number } | null>(null)
  const pointerKind = useRef('mouse')
  /** 점에서 시작한 누름 뒤의 click 은 더하기로 치지 않는다 */
  const skipClick = useRef(false)
  const focusNext = useRef<number | null>(null)
  const keyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const name = t(...CHANNEL_NAME[channel])
  const sel = picked !== null && picked < points.length ? picked : null

  const read = (): CurvePoint[] => {
    const v = editor().current()?.params.curve[channel]
    return v && v.length >= 2 ? v : IDENTITY_CURVE
  }
  const write = (next: CurvePoint[]): void => editor().setValue(path, next)
  const commit = (): void => {
    if (keyTimer.current) clearTimeout(keyTimer.current)
    keyTimer.current = null
    editor().commit(name)
  }
  const commitSoon = (): void => {
    if (keyTimer.current) clearTimeout(keyTimer.current)
    keyTimer.current = setTimeout(commit, KEY_COMMIT_DELAY)
  }

  // 떠날 때 미뤄 둔 기록(채널이 바뀌면 새로 만들어진다)
  const nameRef = useRef(name)
  nameRef.current = name
  useEffect(
    () => () => {
      if (keyTimer.current) {
        clearTimeout(keyTimer.current)
        editor().commit(nameRef.current)
      }
    },
    [],
  )

  // 새 점 · 지운 뒤 이웃 점으로 초점
  useEffect(() => {
    if (focusNext.current === null) return
    const el = plotRef.current?.querySelector<HTMLElement>(`[data-point="${focusNext.current}"]`)
    focusNext.current = null
    el?.focus({ preventScroll: true })
  })

  const locate = (e: { clientX: number; clientY: number }): { x: number; y: number; out: number } => {
    const r = plotRef.current?.getBoundingClientRect()
    if (!r || r.width === 0 || r.height === 0) return { x: 0, y: 0, out: 0 }
    return {
      x: clamp((e.clientX - r.left) / r.width, 0, 1),
      y: clamp(1 - (e.clientY - r.top) / r.height, 0, 1),
      out: Math.max(r.left - e.clientX, e.clientX - r.right, r.top - e.clientY, e.clientY - r.bottom),
    }
  }

  const moveTo = (index: number, x: number, y: number): void => {
    const pts = read()
    if (index >= pts.length) return
    const lo = index > 0 ? pts[index - 1][0] + MIN_GAP : 0
    const hi = index < pts.length - 1 ? pts[index + 1][0] - MIN_GAP : 1
    const nx = lo <= hi ? clamp(x, lo, hi) : pts[index][0]
    const next = pts.slice()
    next[index] = [round(nx), round(clamp(y, 0, 1))]
    if (next[index][0] === pts[index][0] && next[index][1] === pts[index][1]) return
    write(next)
  }

  /** 점을 더하고 그 번호를 돌려준다. 자리가 없으면 가장 가까운 점 */
  const addAt = (x: number, y: number): { index: number; added: boolean } => {
    const pts = read()
    let at = pts.findIndex((p) => p[0] > x)
    if (at < 0) at = pts.length
    const prev = pts[at - 1]
    const next = pts[at]
    const fits = pts.length < MAX_POINTS && (!prev || x - prev[0] >= MIN_GAP) && (!next || next[0] - x >= MIN_GAP)
    if (!fits) {
      const near = prev && (!next || x - prev[0] <= next[0] - x) ? at - 1 : at
      return { index: Math.min(near, pts.length - 1), added: false }
    }
    const out = pts.slice()
    out.splice(at, 0, [round(x), round(y)])
    write(out)
    return { index: at, added: true }
  }

  /** 가운데 점은 지우고, 끝 점은 제자리로 */
  const removeAt = (index: number): void => {
    const pts = read()
    if (index >= pts.length) return
    const edge = index === 0 || index === pts.length - 1
    if (edge || pts.length <= 2) {
      const next = pts.slice()
      next[index] = index === 0 ? [0, 0] : [1, 1]
      write(next)
      setPicked(index)
    } else {
      write(pts.filter((_, i) => i !== index))
      setPicked(null)
      focusNext.current = Math.max(0, index - 1)
    }
    commit()
  }

  const begin = (e: ReactPointerEvent, index: number, added: boolean): void => {
    drag.current = { pointer: e.pointerId, index, startX: e.clientX, startY: e.clientY, moved: false, added }
    setPicked(index)
    setRemoving(false)
    plotRef.current?.setPointerCapture(e.pointerId)
  }

  const onPlotDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    pointerKind.current = e.pointerType
    skipClick.current = false
    // 터치는 떼었을 때 더한다(끌면 패널이 스크롤)
    if (!hasDoc || e.button !== 0 || e.pointerType === 'touch' || drag.current) return
    const p = locate(e)
    const made = addAt(p.x, p.y)
    focusNext.current = made.index
    begin(e, made.index, made.added)
  }

  const onPlotClick = (e: ReactMouseEvent<HTMLDivElement>): void => {
    if (!hasDoc || pointerKind.current !== 'touch' || skipClick.current || e.target !== e.currentTarget) return
    const p = locate(e)
    const made = addAt(p.x, p.y)
    setPicked(made.index)
    if (made.added) commit()
  }

  const onPointDown = (e: ReactPointerEvent<HTMLButtonElement>, index: number): void => {
    pointerKind.current = e.pointerType
    e.stopPropagation()
    skipClick.current = true
    if (!hasDoc || e.button !== 0 || drag.current) return
    e.currentTarget.focus({ preventScroll: true })
    begin(e, index, false)
  }

  const onMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const d = drag.current
    if (!d || d.pointer !== e.pointerId) return
    if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < DRAG_PX) return
    d.moved = true
    const p = locate(e)
    const pts = read()
    const removable = d.index > 0 && d.index < pts.length - 1 && p.out > REMOVE_PX
    setRemoving(removable)
    moveTo(d.index, p.x, p.y)
  }

  const end = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean): void => {
    const d = drag.current
    if (!d || d.pointer !== e.pointerId) return
    drag.current = null
    if (plotRef.current?.hasPointerCapture(e.pointerId)) plotRef.current.releasePointerCapture(e.pointerId)
    const out = !cancelled && d.moved && locate(e).out > REMOVE_PX
    setRemoving(false)
    if (out && d.index > 0 && d.index < read().length - 1) {
      removeAt(d.index)
      lastTap.current = null
      return
    }
    if (d.moved || d.added) {
      commit()
      lastTap.current = d.added && !d.moved ? { index: d.index, time: performance.now() } : null
      return
    }
    // 제자리에서 두 번 = 지우기
    const now = performance.now()
    if (lastTap.current && lastTap.current.index === d.index && now - lastTap.current.time < DOUBLE_MS) {
      lastTap.current = null
      removeAt(d.index)
    } else lastTap.current = { index: d.index, time: now }
  }

  const onPointKey = (e: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      removeAt(index)
      return
    }
    const step = e.shiftKey ? KEY_STEP_BIG : KEY_STEP
    const dx = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0
    const dy = e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0
    if (dx === 0 && dy === 0) return
    e.preventDefault()
    const p = read()[index]
    if (!p) return
    // 8비트 칸에 맞춰 옮긴다
    moveTo(index, dx === 0 ? p[0] : Math.round((p[0] + dx) * LEVELS) / LEVELS, dy === 0 ? p[1] : Math.round((p[1] + dy) * LEVELS) / LEVELS)
    commitSoon()
  }

  /** 가장 넓은 빈 곳 한가운데, 곡선 위에 */
  const addMiddle = (): void => {
    const pts = read()
    let at = 0
    for (let i = 1; i < pts.length - 1; i++) if (pts[i + 1][0] - pts[i][0] > pts[at + 1][0] - pts[at][0]) at = i
    const x = (pts[at][0] + pts[at + 1][0]) / 2
    const lut = curveLut(pts, 256)
    const made = addAt(x, lut[Math.round(x * 255)])
    if (!made.added) return
    setPicked(made.index)
    focusNext.current = made.index
    commit()
  }

  const setField = (axis: 0 | 1, v: number): void => {
    if (sel === null) return
    const p = read()[sel]
    if (!p) return
    moveTo(sel, axis === 0 ? v : p[0], axis === 1 ? v : p[1])
    commit()
  }

  const selPoint = sel === null ? null : points[sel]
  const full = points.length >= MAX_POINTS

  return (
    <div className="curve" data-channel={channel} data-disabled={!hasDoc || undefined}>
      <div
        ref={plotRef}
        className="curve-plot"
        role="group"
        aria-label={name}
        data-removing={removing || undefined}
        onPointerDown={onPlotDown}
        onPointerMove={onMove}
        onPointerUp={(e) => end(e, false)}
        onPointerCancel={(e) => end(e, true)}
        onLostPointerCapture={(e) => end(e, true)}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onPlotClick}
      >
        <svg className="curve-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <CurveHistogram channel={channel} />
          <path className="curve-grid" d="M25 0V100M50 0V100M75 0V100M0 25H100M0 50H100M0 75H100" />
          <path className="curve-base" d="M0 100L100 0" />
          <path className="curve-line" d={linePath(points)} />
        </svg>
        {points.map((p, i) => (
          <button
            key={i}
            type="button"
            className="curve-point"
            data-point={i}
            data-picked={sel === i || undefined}
            data-removing={(removing && sel === i) || undefined}
            style={{ left: `${p[0] * 100}%`, top: `${(1 - p[1]) * 100}%` }}
            disabled={!hasDoc}
            aria-label={t(`점 ${i + 1}: 입력 ${level(p[0])}, 출력 ${level(p[1])}`, `Point ${i + 1}: input ${level(p[0])}, output ${level(p[1])}`)}
            aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Delete"
            onPointerDown={(e) => onPointDown(e, i)}
            onFocus={() => setPicked(i)}
            onKeyDown={(e) => onPointKey(e, i)}
          />
        ))}
      </div>
      <div className="curve-bar">
        <LevelField label={t('입력', 'In')} value={selPoint ? selPoint[0] : null} disabled={!hasDoc || sel === null} onCommit={(v) => setField(0, v)} />
        <LevelField label={t('출력', 'Out')} value={selPoint ? selPoint[1] : null} disabled={!hasDoc || sel === null} onCommit={(v) => setField(1, v)} />
        <span className="curve-bar-gap" />
        <IconButton icon="plus" size="s" label={t('점 더하기', 'Add point')} disabled={!hasDoc || full} onClick={addMiddle} />
        <IconButton
          icon="trash"
          size="s"
          label={sel !== null && (sel === 0 || sel === points.length - 1) ? t('끝 점 제자리로', 'Reset end point') : t('점 지우기', 'Remove point')}
          disabled={!hasDoc || sel === null}
          onClick={() => sel !== null && removeAt(sel)}
        />
      </div>
    </div>
  )
}
