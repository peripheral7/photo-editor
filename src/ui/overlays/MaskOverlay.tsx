// 부분 보정 손잡이 — 도구가 'mask' 일 때 보기 창의 .viewport-overlay 안에 놓인다. props 없음.
//
// 고른 것: 선형 = 시작(100%) · 끝(0%) · 가운데(옮기기), 원형 = 가운데 · 축 끝 4 · 돌리기 · 부드러움.
// 고르지 않은 것은 점 하나(누르면 고른다). 끄는 동안 updateMask, 놓으면 commit. 손잡이에 초점이 있으면 화살표로 1화소(Shift 10).
// 좌표는 viewMath 의 oriented ↔ screen 변환만 쓴다. 범위의 뜻은 maskMath.ts(엔진과 같다).
import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import type { Pt } from '../../core/geometry'
import type { LocalMask } from '../../core/types'
import { editor, useEditor, useValue } from '../../state'
import { t } from '../i18n'
import { currentViewMap, useViewMap, type ViewMap } from '../viewMath'
import { ARROWS, isTyping } from './keys'
import { clampPos, ellipsePoint, featherRadial, moveMask, resizeRadial, rotateRadial } from './maskMath'
import '../../styles/mask.css'

const L_AREA = { ko: '부분 보정 범위', en: 'Mask area' }
const KEY_COMMIT_DELAY = 400
/** 돌리기 손잡이가 축 끝에서 떨어진 거리(CSS 화소) */
const ROTATE_STEM = 30
/** 부드러움 손잡이가 가운데에서 떨어지는 최소 거리 */
const FEATHER_GAP = 18
const ELLIPSE_STEPS = 72
/** 부드러움 손잡이가 놓이는 방향(축 좌표) */
const FEATHER_DIR = { x: Math.SQRT1_2, y: -Math.SQRT1_2 }
const FAR = 4000
/** 창 가장자리에서 이만큼 안이어야 손잡이가 보이는 것으로 친다 */
const EDGE = 14

type Mods = { shiftKey: boolean }

interface HandleProps {
  kind: 'pin' | 'move' | 'start' | 'end' | 'size' | 'rotate' | 'feather'
  at: Pt
  label: string
  current?: boolean
  dim?: boolean
  /** 손잡이가 갈 화면 자리 */
  onDrag?: (p: Pt, mods: Mods) => void
  onPick?: () => void
  onRemove?: () => void
}

function Handle({ kind, at, label, current, dim, onDrag, onPick, onRemove }: HandleProps) {
  const grab = useRef<{ id: number; dx: number; dy: number; moved: boolean } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flush = (): void => {
    if (!timer.current) return
    clearTimeout(timer.current)
    timer.current = null
    editor().commit(L_AREA)
  }
  useEffect(() => flush, [])

  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    onPick?.()
    if (!onDrag) return
    const p = currentViewMap().fromClient(e)
    e.currentTarget.setPointerCapture(e.pointerId)
    grab.current = { id: e.pointerId, dx: at.x - p.x, dy: at.y - p.y, moved: false }
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>): void => {
    const g = grab.current
    if (!g || g.id !== e.pointerId || !onDrag) return
    const p = currentViewMap().fromClient(e)
    g.moved = true
    onDrag({ x: p.x + g.dx, y: p.y + g.dy }, e)
  }
  const onPointerUp = (e: ReactPointerEvent<HTMLButtonElement>): void => {
    const g = grab.current
    if (!g || g.id !== e.pointerId) return
    grab.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    if (g.moved) editor().commit(L_AREA)
  }
  const onKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>): void => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if ((e.key === 'Delete' || e.key === 'Backspace') && onRemove) {
      e.preventDefault()
      onRemove()
      return
    }
    const dir = ARROWS[e.key]
    if (!dir || !onDrag) return
    e.preventDefault()
    const step = e.shiftKey ? 10 : 1
    onDrag({ x: at.x + dir.x * step, y: at.y + dir.y * step }, { shiftKey: false })
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(flush, KEY_COMMIT_DELAY)
  }

  return (
    <button
      type="button"
      className="mask-handle"
      data-kind={kind}
      data-dim={dim || undefined}
      style={{ left: at.x, top: at.y }}
      aria-label={label}
      aria-pressed={kind === 'pin' || kind === 'move' ? !!current : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClick={onDrag ? undefined : onPick}
      onKeyDown={onKeyDown}
    />
  )
}

const maskName = (m: LocalMask, i: number): string => `${m.type === 'linear' ? t('선형', 'Linear') : t('원형', 'Radial')} ${i + 1}`

const fmt = (p: Pt): string => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`

// 화면에서 p 를 지나고 dir 에 수직인 긴 선
function crossLine(p: Pt, dir: Pt): string {
  const len = Math.hypot(dir.x, dir.y) || 1
  const nx = (-dir.y / len) * FAR
  const ny = (dir.x / len) * FAR
  return `M${fmt({ x: p.x - nx, y: p.y - ny })}L${fmt({ x: p.x + nx, y: p.y + ny })}`
}

function ellipsePath(m: LocalMask, map: ViewMap, k: number): string {
  let d = ''
  for (let i = 0; i < ELLIPSE_STEPS; i++) {
    const a = (i / ELLIPSE_STEPS) * Math.PI * 2
    d += `${i === 0 ? 'M' : 'L'}${fmt(map.orientedToScreen(ellipsePoint(m, map.oriented, Math.cos(a) * k, Math.sin(a) * k)))}`
  }
  return `${d}Z`
}

function Line({ d, dashed }: { d: string; dashed?: boolean }) {
  return (
    <>
      <path className="mask-line-edge" d={d} />
      <path className="mask-line" d={d} data-dashed={dashed || undefined} />
    </>
  )
}

export function MaskOverlay() {
  const masks = useValue<LocalMask[]>('masks')
  const activeId = useEditor((s) => s.activeMaskId)
  const map = useViewMap()
  const o = map.oriented

  // 범위 보기 켜고 끄기(O)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const s = editor()
      if (s.dialog || s.tool !== 'mask' || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return
      if (e.key.toLowerCase() !== 'o' || !s.activeMaskId) return
      e.preventDefault()
      s.setFlags({ maskOverlay: s.flags.maskOverlay === null ? s.activeMaskId : null })
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  const toOriented = (p: Pt): Pt => currentViewMap().screenToOriented(p)
  const patch = (m: LocalMask, next: Parameters<ReturnType<typeof editor>['updateMask']>[1]): void => editor().updateMask(m.id, next)
  const remove = (m: LocalMask) => (): void => editor().removeMask(m.id)

  const lines: string[] = []
  const dashed: string[] = []
  const thin: string[] = []
  const handles: ReactNode[] = []

  masks.forEach((m, i) => {
    const name = maskName(m, i)
    const anchor = m.type === 'linear' ? { x: (m.x0 + m.x1) / 2, y: (m.y0 + m.y1) / 2 } : { x: m.x0, y: m.y0 }
    const center = map.orientedToScreen(anchor)
    if (m.id !== activeId) {
      handles.push(<Handle key={m.id} kind="pin" at={center} label={t(`${name} 고르기`, `Select ${name}`)} dim={!m.on} onPick={() => editor().setActiveMask(m.id)} />)
      return
    }
    const move = (
      <Handle key={`${m.id}-move`} kind="move" at={center} current label={t(`${name} 옮기기`, `Move ${name}`)} onDrag={(p) => patch(m, moveMask(m, toOriented(p)))} onRemove={remove(m)} />
    )
    if (m.type === 'linear') {
      const a = map.orientedToScreen({ x: m.x0, y: m.y0 })
      const b = map.orientedToScreen({ x: m.x1, y: m.y1 })
      const dir = { x: b.x - a.x, y: b.y - a.y }
      lines.push(crossLine(a, dir))
      dashed.push(crossLine(b, dir))
      thin.push(`M${fmt(a)}L${fmt(b)}`)
      handles.push(
        move,
        <Handle
          key={`${m.id}-a`}
          kind="start"
          at={a}
          label={t(`${name} 시작(보정이 다 걸리는 쪽)`, `${name} start (full effect)`)}
          onDrag={(p) => {
            const q = toOriented(p)
            patch(m, { x0: clampPos(q.x), y0: clampPos(q.y) })
          }}
          onRemove={remove(m)}
        />,
        <Handle
          key={`${m.id}-b`}
          kind="end"
          at={b}
          label={t(`${name} 끝(보정이 사라지는 쪽)`, `${name} end (no effect)`)}
          onDrag={(p) => {
            const q = toOriented(p)
            patch(m, { x1: clampPos(q.x), y1: clampPos(q.y) })
          }}
          onRemove={remove(m)}
        />,
      )
      return
    }
    const inner = 1 - m.feather / 100
    lines.push(ellipsePath(m, map, 1))
    if (inner > 0.01 && inner < 0.995) dashed.push(ellipsePath(m, map, inner))
    const end = (u: number, v: number): Pt => map.orientedToScreen(ellipsePoint(m, o, u, v))
    // 돌리기 손잡이: rx 축 끝에서 조금 밖. 그 끝이 창 밖이면 반대쪽 끝에
    const knobAt = (tip: Pt): Pt => {
      const len = Math.hypot(tip.x - center.x, tip.y - center.y) || 1
      return { x: tip.x + ((tip.x - center.x) / len) * ROTATE_STEM, y: tip.y + ((tip.y - center.y) / len) * ROTATE_STEM }
    }
    const seen = (p: Pt): boolean => p.x > EDGE && p.y > EDGE && p.x < map.box.width - EDGE && p.y < map.box.height - EDGE
    const east = end(1, 0)
    const west = end(-1, 0)
    const opposite = !seen(knobAt(east)) && seen(knobAt(west))
    const tip = opposite ? west : east
    const knob = knobAt(tip)
    thin.push(`M${fmt(tip)}L${fmt(knob)}`)
    // 부드러움 손잡이: 안쪽 타원 위. 가운데 손잡이와 겹치지 않게 조금 띄운다
    let soft = end(FEATHER_DIR.x * inner, FEATHER_DIR.y * inner)
    const gap = Math.hypot(soft.x - center.x, soft.y - center.y)
    if (gap < FEATHER_GAP) {
      const far = end(FEATHER_DIR.x, FEATHER_DIR.y)
      const len = Math.hypot(far.x - center.x, far.y - center.y) || 1
      soft = { x: center.x + ((far.x - center.x) / len) * FEATHER_GAP, y: center.y + ((far.y - center.y) / len) * FEATHER_GAP }
    }
    const size = (key: string, u: number, v: number, axis: 'x' | 'y', label: string) => (
      <Handle key={`${m.id}-${key}`} kind="size" at={end(u, v)} label={label} onDrag={(p, mods) => patch(m, resizeRadial(m, o, axis, toOriented(p), mods.shiftKey))} onRemove={remove(m)} />
    )
    const wide = t(`${name} 너비`, `${name} width`)
    const tall = t(`${name} 높이`, `${name} height`)
    handles.push(
      move,
      size('e', 1, 0, 'x', wide),
      size('w', -1, 0, 'x', wide),
      size('s', 0, 1, 'y', tall),
      size('n', 0, -1, 'y', tall),
      <Handle key={`${m.id}-rot`} kind="rotate" at={knob} label={t(`${name} 기울기`, `${name} angle`)} onDrag={(p, mods) => patch(m, rotateRadial(m, o, toOriented(p), mods.shiftKey, opposite))} onRemove={remove(m)} />,
      <Handle key={`${m.id}-soft`} kind="feather" at={soft} label={t(`${name} 경계 부드럽게`, `${name} feather`)} onDrag={(p) => patch(m, featherRadial(m, o, toOriented(p)))} onRemove={remove(m)} />,
    )
  })

  return (
    <div className="mask-layer">
      <svg className="mask-lines" width={map.box.width} height={map.box.height} aria-hidden="true">
        {thin.map((d, i) => (
          <path key={`t${i}`} className="mask-line-thin" d={d} />
        ))}
        {lines.map((d, i) => (
          <Line key={`l${i}`} d={d} />
        ))}
        {dashed.map((d, i) => (
          <Line key={`d${i}`} d={d} dashed />
        ))}
      </svg>
      {handles}
    </div>
  )
}
