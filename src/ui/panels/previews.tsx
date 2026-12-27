// 작은 미리보기 줄 세우기 — 「자동」 · 「필터」 탭이 같이 쓴다.
// renderThumb 은 동기라 보이는 칸부터 한 프레임에 몇 장씩만 그린다. 끄는 중에는 미룬다.
//
//   const queue = usePreviews(source, docId)   source(id) → 그릴 값(null = 아직 못 그림). 값이 바뀔 때만 새 함수로
//   <Preview queue={queue} id="film-soft" />   칸 크기는 CSS(.preview 는 칸을 가득 채워 잘라 보여 준다)
import { useEffect, useRef, useState } from 'react'
import { outputSize } from '../../core/geometry'
import type { EditParams, ResolvedParams } from '../../core/types'
import { editor, effectiveParams, type Doc } from '../../state'
import '../../styles/previews.css'

export type PreviewSource = (id: string) => ResolvedParams | null

/** 한 프레임에 미리보기 그리기에 쓰는 시간 */
const FRAME_BUDGET_MS = 6
/** 끄는 중에 마지막 변화 뒤 기다리는 시간 */
const DRAG_SETTLE_MS = 220
const MIN_EDGE = 64
const MAX_EDGE = 320
const EDGE_STEP = 32
const MAX_DPR = 2
/** 화면 밖이어도 이만큼 가까우면 미리 그린다 */
const NEAR_MARGIN = '96px'

interface Entry {
  id: string
  canvas: HTMLCanvasElement
  seen: boolean
  rev: number
}

export class PreviewQueue {
  private entries = new Map<HTMLCanvasElement, Entry>()
  private cache = new Map<string, { rev: number; data: ImageData }>()
  private io: IntersectionObserver | null = null
  private source: PreviewSource | null = null
  private rev = 0
  private raf = 0
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor() {
    if (typeof IntersectionObserver === 'undefined') return
    this.io = new IntersectionObserver(
      (items) => {
        let wake = false
        for (const it of items) {
          const e = this.entries.get(it.target as HTMLCanvasElement)
          if (!e) continue
          e.seen = it.isIntersecting
          if (e.seen && e.rev !== this.rev) wake = true
        }
        if (wake) this.kick()
      },
      { rootMargin: NEAR_MARGIN },
    )
  }

  /** 그릴 값이 바뀜 → 모두 다시. delay 만큼 조용하면 시작 */
  setSource(source: PreviewSource | null, delay: number): void {
    this.source = source
    this.rev++
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (delay > 0)
      this.timer = setTimeout(() => {
        this.timer = null
        this.kick()
      }, delay)
    else this.kick()
  }

  attach(id: string, canvas: HTMLCanvasElement): void {
    const e: Entry = { id, canvas, seen: this.io === null, rev: -1 }
    this.entries.set(canvas, e)
    // 앞서 그린 것이 있으면 먼저 보여 준다(탭을 오갈 때 빈칸 없음)
    const old = this.cache.get(id)
    if (old) {
      put(canvas, old.data)
      e.rev = old.rev
    }
    this.io?.observe(canvas)
    if (e.seen && e.rev !== this.rev) this.kick()
  }

  detach(canvas: HTMLCanvasElement): void {
    this.entries.delete(canvas)
    this.io?.unobserve(canvas)
  }

  /** 다른 사진으로 바뀜 → 앞 사진의 그림을 걷는다 */
  clear(): void {
    this.cache.clear()
    for (const e of this.entries.values()) {
      e.rev = -1
      e.canvas.removeAttribute('data-drawn')
    }
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer)
    if (this.raf) cancelAnimationFrame(this.raf)
    this.timer = null
    this.raf = 0
    this.io?.disconnect()
    this.entries.clear()
    this.cache.clear()
    this.source = null
  }

  private kick(): void {
    if (this.raf || this.timer) return
    this.raf = requestAnimationFrame(this.tick)
  }

  private tick = (): void => {
    this.raf = 0
    const r = editor().getRenderer()
    const source = this.source
    if (!r || !source || !r.hasImage()) return
    const src = r.sourceSize()
    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1)
    const start = performance.now()
    let done = 0
    for (const e of this.entries.values()) {
      if (e.rev === this.rev || !e.seen) continue
      if (done > 0 && performance.now() - start > FRAME_BUDGET_MS) {
        this.raf = requestAnimationFrame(this.tick)
        return
      }
      const rev = this.rev
      e.rev = rev
      done++
      try {
        const p = source(e.id)
        if (!p) continue
        const data = r.renderThumb(p, coverEdge(e.canvas, outputSize(p.geometry, src.width, src.height), dpr))
        if (data.width <= 1 && data.height <= 1) continue
        put(e.canvas, data)
        this.cache.set(e.id, { rev, data })
      } catch (err) {
        console.warn('[미리보기] 그리기 실패', e.id, err)
      }
    }
  }
}

// 칸을 가득 채우는 데 필요한 긴 변(화소)
function coverEdge(canvas: HTMLCanvasElement, out: { width: number; height: number }, dpr: number): number {
  const cw = Math.max(1, canvas.clientWidth) * dpr
  const ch = Math.max(1, canvas.clientHeight) * dpr
  const a = out.width / Math.max(1, out.height)
  const need = a >= 1 ? Math.max(cw, ch * a) : Math.max(ch, cw / a)
  return Math.min(MAX_EDGE, Math.max(MIN_EDGE, Math.ceil(need / EDGE_STEP) * EDGE_STEP))
}

function put(canvas: HTMLCanvasElement, data: ImageData): void {
  if (canvas.width !== data.width) canvas.width = data.width
  if (canvas.height !== data.height) canvas.height = data.height
  canvas.getContext('2d')?.putImageData(data, 0, 0)
  canvas.setAttribute('data-drawn', '')
}

/** 탭 하나의 미리보기 줄. source 가 바뀌면 전부 다시 그리고, scope(문서)가 바뀌면 앞 그림을 걷는다 */
export function usePreviews(source: PreviewSource | null, scope: string | null | undefined): PreviewQueue {
  const [queue] = useState(() => new PreviewQueue())
  useEffect(() => () => queue.dispose(), [queue])
  useEffect(() => queue.clear(), [queue, scope])
  useEffect(() => {
    queue.setSource(source, editor().current()?.dirty ? DRAG_SETTLE_MS : 0)
  }, [queue, source])
  return queue
}

export function Preview({ queue, id }: { queue: PreviewQueue; id: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    queue.attach(id, canvas)
    return () => queue.detach(canvas)
  }, [queue, id])
  return <canvas ref={ref} className="preview" aria-hidden="true" />
}

/** 미리보기 · 내보내기와 같은 눈으로 본 편집값(꺼 둔 구역 · 지운 LUT 반영) */
export function previewParams(doc: Pick<Doc, 'disabled'>, params: EditParams): EditParams {
  const p = effectiveParams({ params, disabled: doc.disabled })
  if (p.lut.id && !editor().luts.some((l) => l.id === p.lut.id)) return { ...p, lut: { ...p.lut, id: null } }
  return p
}

/** 지금 문서가 화면에 올라와 미리보기를 그릴 수 있으면 그 문서 */
export function shownDoc(): Doc | null {
  const s = editor()
  const d = s.current()
  return d && s.shownId === d.id ? d : null
}
