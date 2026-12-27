// 보기 창: 렌더러를 만들고 편집값 · 깃발 · 보기 틀을 넘긴다. 휠/핀치 확대, 끌어 이동, 더블클릭 맞춤↔100%, 길게 눌러 원본.
//
// 오버레이 자리: <div class="viewport-overlay"> — 창을 가득 덮고 pointer-events: none.
//   오버레이 부품은 잡을 수 있는 요소에만 pointer-events: auto 를 준다. 그 요소에서 시작한 포인터는 보기 창이 끌기 · 확대로 쓰지 않는다.
//   좌표는 viewMath.ts 의 useViewMap()(screen = 이 자리의 left/top).
import { useEffect, useRef, type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import type { LocalText, Renderer } from '../core/types'
import { bootRedact, useRedact } from '../redact/session'
import { editor, modules, runtime, useDoc, useEditor, useViewTransform, type Doc } from '../state'
import { t, tx } from './i18n'
import { Button } from './kit'
import { CropOverlay } from './overlays/CropOverlay'
import { MaskOverlay } from './overlays/MaskOverlay'
import { RedactOverlay } from './overlays/RedactOverlay'
import { WbPickOverlay } from './overlays/WbPickOverlay'

const MAX_DPR = 3
const HISTOGRAM_DELAY = 140
const DRAG_SLOP = 4
const LONG_PRESS_MS = 420
const DOUBLE_TAP_MS = 320
const DOUBLE_TAP_SLOP = 28
const WHEEL_ZOOM = 0.0016
const PINCH_WHEEL_ZOOM = 0.012

const NO_WEBGL: LocalText = {
  ko: '이 브라우저에서는 그래픽 가속(WebGL2)을 쓸 수 없어 사진을 그릴 수 없어요. 브라우저를 최신으로 올리거나 하드웨어 가속을 켜 주세요.',
  en: 'This browser cannot use WebGL2, so photos cannot be drawn. Update the browser or turn on hardware acceleration.',
}

export function Viewport() {
  const stageRef = useRef<HTMLDivElement>(null)
  const holderRef = useRef<HTMLDivElement>(null)
  const drawRef = useRef<() => void>(() => {})

  const doc = useDoc()
  const shown = useEditor((s) => s.currentId !== null && s.shownId === s.currentId)
  const rendererReady = useEditor((s) => s.rendererReady)
  const rendererError = useEditor((s) => s.rendererError)
  const imageRev = useEditor((s) => s.imageRev)
  const tool = useEditor((s) => s.tool)
  const redactSub = useRedact((s) => s.sub === 'redact')
  const flags = useEditor((s) => s.flags)
  const luts = useEditor((s) => s.luts)
  const fit = useEditor((s) => s.view.fit)
  const vt = useViewTransform()
  const ready = shown && rendererReady

  // 렌더러 만들기 — 캔버스는 렌더러와 같이 만들고 같이 버린다
  useEffect(() => {
    const holder = holderRef.current
    if (!holder) return
    const canvas = document.createElement('canvas')
    canvas.className = 'viewport-canvas'
    holder.append(canvas)
    let r: Renderer
    let histTimer: ReturnType<typeof setTimeout> | null = null
    let histDirty = false
    try {
      r = modules.createRenderer(canvas)
    } catch (err) {
      console.warn('[렌더러] 만들기 실패', err)
      canvas.remove()
      editor().attachRenderer(null, NO_WEBGL)
      return
    }
    // WebGL2 가 없으면 엔진이 빈 렌더러를 준다
    if (!r.caps.webgl2) {
      r.dispose()
      canvas.remove()
      editor().attachRenderer(null, NO_WEBGL)
      return
    }
    const readHistogram = (): void => {
      histTimer = null
      const s = editor()
      if (!histDirty || !r.hasImage() || s.shownId !== s.currentId) return
      histDirty = false
      try {
        s.setHistogram(r.readHistogram())
      } catch (err) {
        console.warn('[히스토그램] 실패', err)
      }
    }
    r.onRendered(() => {
      if (histDirty && histTimer === null) histTimer = setTimeout(readHistogram, HISTOGRAM_DELAY)
    })
    drawRef.current = () => {
      histDirty = true
      r.requestRender()
    }
    editor().attachRenderer(r)
    bootRedact()
    return () => {
      if (histTimer) clearTimeout(histTimer)
      drawRef.current = () => {}
      r.onRendered(null)
      editor().attachRenderer(null)
      r.dispose()
      canvas.remove()
    }
  }, [])

  // 창 크기
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    runtime.stage = stage
    const measure = (): void => {
      editor().setBox({ width: stage.clientWidth, height: stage.clientHeight, dpr: Math.min(MAX_DPR, window.devicePixelRatio || 1) })
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(stage)
    window.addEventListener('resize', measure)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measure)
      if (runtime.stage === stage) runtime.stage = null
    }
  }, [])

  const params = doc?.params
  const disabled = doc?.disabled
  const linearSource = doc?.linearSource
  const lutId = params?.lut.id ?? null
  const dirty = doc?.dirty ?? false

  // 편집값 → 렌더러
  useEffect(() => {
    const r = runtime.renderer
    if (!r || !ready || !r.hasImage()) return
    r.setParams(editor().resolved())
    // 끄는 동안 가볍게
    r.setInteractive?.(dirty)
    drawRef.current()
  }, [ready, imageRev, params, disabled, linearSource, tool, luts, dirty])

  useEffect(() => {
    const r = runtime.renderer
    if (!r || !ready) return
    r.setLut(lutId ? (luts.find((l) => l.id === lutId) ?? null) : null)
    drawRef.current()
  }, [ready, imageRev, lutId, luts])

  useEffect(() => {
    const r = runtime.renderer
    if (!r || !ready) return
    r.setFlags(flags)
    drawRef.current()
  }, [ready, imageRev, flags])

  useEffect(() => {
    const r = runtime.renderer
    if (!r || !ready) return
    // 캔버스 화소 크기는 엔진이 그릴 때 맞춘다
    r.setView(vt)
    drawRef.current()
  }, [ready, imageRev, vt])

  useGestures(stageRef)

  const zoomed = !fit
  return (
    <div ref={stageRef} className="viewport" data-zoomed={zoomed || undefined} data-tool={tool}>
      <div ref={holderRef} className="viewport-canvas-holder" data-hidden={!ready || undefined} />
      <div className="viewport-overlay">
        {ready && tool === 'crop' && <CropOverlay />}
        {ready && tool === 'mask' && (redactSub ? <RedactOverlay /> : <MaskOverlay />)}
        {ready && tool === 'wbpick' && <WbPickOverlay />}
        {ready && flags.split !== null && <SplitHandle value={flags.split} />}
      </div>
      {rendererError ? (
        <div className="viewport-note" role="alert">
          <p>{tx(rendererError)}</p>
        </div>
      ) : (
        doc && <DocStatus doc={doc} shown={shown} />
      )}
      {ready && <Hud scale={vt.scale} fit={fit} before={flags.before} split={flags.split !== null} previewOnly={!!doc?.previewOnly} />}
    </div>
  )
}

// ───────── 여는 중 · 실패 ─────────

function stageText(doc: Doc): string {
  const raw = doc.kind === 'raw' || doc.status === 'preview'
  switch (doc.progress?.stage) {
    case 'preview':
      return t('미리보기를 꺼내는 중', 'Reading the preview')
    case 'decode':
      return raw ? t('RAW 원본을 푸는 중', 'Decoding RAW data') : t('사진을 푸는 중', 'Decoding')
    case 'done':
      return t('마무리하는 중', 'Finishing')
    default:
      return t('파일을 읽는 중', 'Reading the file')
  }
}

function DocStatus({ doc, shown }: { doc: Doc; shown: boolean }) {
  if (doc.status === 'error') {
    return (
      <div className="viewport-note" role="alert">
        <p className="viewport-note-title">{doc.name}</p>
        <p>{doc.error ? tx(doc.error) : t('이 파일을 열지 못했어요.', 'This file could not be opened.')}</p>
        <div className="viewport-note-actions">
          <Button onClick={() => editor().retryDoc(doc.id)}>{t('다시 시도', 'Try again')}</Button>
          <Button variant="ghost" onClick={() => editor().closeDoc(doc.id)}>
            {t('목록에서 빼기', 'Remove from list')}
          </Button>
        </div>
      </div>
    )
  }
  const ratio = doc.progress?.ratio
  if (doc.status === 'preview' && shown) {
    // 미리보기는 떠 있고 원본을 푸는 중
    return (
      <div className="viewport-chip viewport-chip-top" role="status">
        <span>{stageText(doc)}</span>
        {ratio !== undefined && <span className="num">{Math.round(ratio * 100)}%</span>}
        <span className="viewport-bar" data-busy={ratio === undefined || undefined} style={{ '--ratio': ratio ?? 0 } as CSSProperties} />
      </div>
    )
  }
  if (shown) return null
  return (
    <div className="viewport-loading" role="status">
      {doc.thumb && <img className="viewport-loading-thumb" src={doc.thumb} alt="" draggable={false} />}
      <p>{stageText(doc)}</p>
      <span className="viewport-bar" data-busy={ratio === undefined || undefined} style={{ '--ratio': ratio ?? 0 } as CSSProperties} />
    </div>
  )
}

// ───────── 보기 창 위 표시 ─────────

function Hud({ scale, fit, before, split, previewOnly }: { scale: number; fit: boolean; before: boolean; split: boolean; previewOnly: boolean }) {
  const percent = Math.round(scale * 100)
  const atFull = Math.abs(scale - 1) < 1e-3
  return (
    <>
      {(before || split) && (
        <div className="viewport-chip viewport-chip-tl" role="status">
          {before ? t('보정 전', 'Before') : t('보정 전 | 보정 후', 'Before | After')}
        </div>
      )}
      {previewOnly && <div className="viewport-chip viewport-chip-tr">{t('내장 미리보기로 열었어요', 'Opened from the embedded preview')}</div>}
      <div className="viewport-zoom" role="group" aria-label={t('확대', 'Zoom')}>
        <button type="button" className="viewport-zoom-btn" aria-pressed={fit} data-tip={`${t('창에 맞춤', 'Fit to window')} (0)`} onClick={() => editor().fitView()}>
          {t('맞춤', 'Fit')}
        </button>
        <button type="button" className="viewport-zoom-btn" aria-pressed={!fit && atFull} data-tip={`${t('실제 크기', 'Actual size')} (1)`} onClick={() => editor().zoomTo(1)}>
          100%
        </button>
        <span className="viewport-zoom-now num" aria-live="off">
          {percent}%
        </span>
      </div>
    </>
  )
}

function SplitHandle({ value }: { value: number }) {
  const drag = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const stage = runtime.stage
    if (!stage || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    const r = stage.getBoundingClientRect()
    editor().setFlags({ split: Math.min(0.98, Math.max(0.02, (e.clientX - r.left) / r.width)) })
  }
  return (
    <div
      className="viewport-split"
      style={{ left: `${value * 100}%` }}
      role="slider"
      tabIndex={0}
      aria-label={t('전후 경계', 'Before / after divider')}
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        e.preventDefault()
      }}
      onPointerMove={drag}
      onKeyDown={(e) => {
        const dir = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
        if (dir === 0) return
        e.preventDefault()
        editor().setFlags({ split: Math.min(0.98, Math.max(0.02, value + dir * 0.02)) })
      }}
    />
  )
}

// ───────── 손짓 ─────────

function useGestures(stageRef: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const pointers = new Map<number, { x: number; y: number }>()
    let start: { x: number; y: number } | null = null
    let moved = false
    let pinch: { dist: number; cx: number; cy: number } | null = null
    let pressTimer: ReturnType<typeof setTimeout> | null = null
    let pressing = false
    let lastTap: { t: number; x: number; y: number } | null = null

    const local = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
      const r = stage.getBoundingClientRect()
      return { x: e.clientX - r.left, y: e.clientY - r.top }
    }
    const usable = (): boolean => {
      const s = editor()
      return s.currentId !== null && s.shownId === s.currentId
    }
    // 오버레이 손잡이 · 창 위 단추에서 시작한 것은 건드리지 않는다
    const own = (target: EventTarget | null): boolean => {
      if (!(target instanceof Element)) return false
      if (target.closest('button, [role="slider"], input, a')) return false
      const overlay = target.closest('.viewport-overlay')
      return !overlay || target === overlay
    }
    const clearPress = (): void => {
      if (pressTimer) clearTimeout(pressTimer)
      pressTimer = null
      if (pressing) {
        pressing = false
        editor().setFlags({ before: false })
      }
    }
    const toggleZoom = (p: { x: number; y: number }): void => {
      const s = editor()
      if (s.view.fit) s.zoomTo(1, p)
      else s.fitView()
    }
    const pinchState = (): { dist: number; cx: number; cy: number } => {
      const [a, b] = [...pointers.values()]
      return { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }
    }

    const onDown = (e: PointerEvent): void => {
      if (!usable() || !own(e.target) || (e.pointerType === 'mouse' && e.button !== 0)) return
      stage.setPointerCapture(e.pointerId)
      const p = local(e)
      pointers.set(e.pointerId, p)
      if (pointers.size === 1) {
        start = p
        moved = false
        // 길게 누르면 원본(도구를 쓰는 중에는 끔)
        if (editor().tool === 'none')
          pressTimer = setTimeout(() => {
            pressTimer = null
            if (moved || pointers.size !== 1) return
            pressing = true
            editor().setFlags({ before: true, split: null })
          }, LONG_PRESS_MS)
      } else if (pointers.size === 2) {
        clearPress()
        moved = true
        pinch = pinchState()
      }
    }

    const onMove = (e: PointerEvent): void => {
      const prev = pointers.get(e.pointerId)
      if (!prev) return
      const p = local(e)
      pointers.set(e.pointerId, p)
      if (pointers.size === 2 && pinch) {
        const next = pinchState()
        const s = editor()
        s.zoomBy(next.dist / pinch.dist, { x: next.cx, y: next.cy })
        editor().panBy(next.cx - pinch.cx, next.cy - pinch.cy)
        pinch = next
        return
      }
      if (pointers.size !== 1 || !start || pressing) return
      if (!moved && Math.hypot(p.x - start.x, p.y - start.y) < DRAG_SLOP) return
      if (!moved) {
        moved = true
        if (pressTimer) clearTimeout(pressTimer)
        pressTimer = null
        stage.setAttribute('data-dragging', '')
      }
      editor().panBy(p.x - prev.x, p.y - prev.y)
    }

    const onUp = (e: PointerEvent): void => {
      const p = pointers.get(e.pointerId)
      if (!p) return
      pointers.delete(e.pointerId)
      if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId)
      if (pointers.size < 2) pinch = null
      if (pointers.size > 0) return
      stage.removeAttribute('data-dragging')
      const wasPress = pressing
      clearPress()
      // 터치 두 번 두드리기(마우스는 dblclick)
      if (e.type === 'pointerup' && e.pointerType !== 'mouse' && !moved && !wasPress) {
        const now = performance.now()
        if (lastTap && now - lastTap.t < DOUBLE_TAP_MS && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < DOUBLE_TAP_SLOP) {
          lastTap = null
          toggleZoom(p)
        } else lastTap = { t: now, x: p.x, y: p.y }
      }
      start = null
    }

    const onDouble = (e: MouseEvent): void => {
      if (!usable() || !own(e.target)) return
      toggleZoom(local(e))
    }

    const onWheel = (e: WheelEvent): void => {
      if (!usable()) return
      e.preventDefault()
      const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 320 : 1
      const k = e.ctrlKey ? PINCH_WHEEL_ZOOM : WHEEL_ZOOM
      editor().zoomBy(Math.exp(-e.deltaY * unit * k), local(e))
    }

    stage.addEventListener('pointerdown', onDown)
    stage.addEventListener('pointermove', onMove)
    stage.addEventListener('pointerup', onUp)
    stage.addEventListener('pointercancel', onUp)
    stage.addEventListener('dblclick', onDouble)
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      clearPress()
      stage.removeEventListener('pointerdown', onDown)
      stage.removeEventListener('pointermove', onMove)
      stage.removeEventListener('pointerup', onUp)
      stage.removeEventListener('pointercancel', onUp)
      stage.removeEventListener('dblclick', onDouble)
      stage.removeEventListener('wheel', onWheel)
    }
  }, [stageRef])
}
