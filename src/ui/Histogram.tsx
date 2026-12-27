// 히스토그램 — RGB 겹침 + 밝기 선, 양 끝 세모(넘침). 세모를 누르면 화면의 넘침 경고를 켜고 끈다.
// 값은 보기 창이 그린 뒤 스토어(histogram)에 넣어 준다 — 끄는 중에도 들어오므로 그리기는 프레임에 한 번으로 묶는다.
import { useEffect, useRef } from 'react'
import type { Histogram as HistogramData } from '../core/types'
import { editor, useEditor } from '../state'
import '../styles/histogram.css'
import { fmtNum, t } from './i18n'

const BINS = 256
const MAX_DPR = 2
/** 이 비율을 넘으면 넘침으로 표시 */
const CLIP_SHOW = 0.001
/** 높이를 잡을 때 빼는 양 끝 칸 수(끝에 몰린 값이 그래프를 납작하게 만들지 않게) */
const EDGE_SKIP = 2
const FILL_ALPHA = 0.7
const LINE_ALPHA = 0.9
const GRID_STEPS = 4
const CHANNELS = [
  ['r', '--ch-r'],
  ['g', '--ch-g'],
  ['b', '--ch-b'],
] as const

function trace(ctx: CanvasRenderingContext2D, bins: Uint32Array, peak: number, w: number, h: number, close: boolean): void {
  const step = w / (BINS - 1)
  ctx.beginPath()
  if (close) ctx.moveTo(0, h)
  for (let i = 0; i < BINS; i++) {
    const y = h - Math.min(1, Math.sqrt(bins[i] / peak)) * (h - 2)
    if (i === 0 && !close) ctx.moveTo(0, y)
    else ctx.lineTo(i * step, y)
  }
  if (close) {
    ctx.lineTo(w, h)
    ctx.closePath()
  }
}

function paint(canvas: HTMLCanvasElement, hist: HistogramData | null): void {
  const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1)
  const w = Math.max(1, Math.round(canvas.clientWidth * dpr))
  const h = Math.max(1, Math.round(canvas.clientHeight * dpr))
  if (canvas.width !== w) canvas.width = w
  if (canvas.height !== h) canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, w, h)
  const css = getComputedStyle(canvas)
  const color = (token: string): string => css.getPropertyValue(token).trim() || '#888'

  // 4등분 눈금
  ctx.globalAlpha = 1
  ctx.fillStyle = color('--line')
  for (let i = 1; i < GRID_STEPS; i++) ctx.fillRect(Math.round((w * i) / GRID_STEPS), 0, 1, h)
  if (!hist || hist.total === 0) return

  let peak = 1
  for (const bins of [hist.r, hist.g, hist.b, hist.l]) for (let i = EDGE_SKIP; i < BINS - EDGE_SKIP; i++) if (bins[i] > peak) peak = bins[i]

  // 채널은 빛처럼 더한다 — 겹친 곳이 밝아진다
  ctx.globalCompositeOperation = 'lighter'
  ctx.globalAlpha = FILL_ALPHA
  for (const [ch, token] of CHANNELS) {
    ctx.fillStyle = color(token)
    trace(ctx, hist[ch], peak, w, h, true)
    ctx.fill()
  }
  // 밝기 선
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = LINE_ALPHA
  ctx.strokeStyle = color('--ch-l')
  ctx.lineWidth = dpr
  ctx.lineJoin = 'round'
  trace(ctx, hist.l, peak, w, h, false)
  ctx.stroke()
  ctx.globalAlpha = 1
}

const percent = (ratio: number): string => `${fmtNum(ratio * 100, ratio >= 0.1 ? 0 : 1)}%`

function ClipMark({ side, ratio, on, disabled }: { side: 'low' | 'high'; ratio: number; on: boolean; disabled: boolean }) {
  const hot = ratio > CLIP_SHOW
  const what = side === 'low' ? t('어두운 곳 뭉침', 'Crushed shadows') : t('밝은 곳 넘침', 'Blown highlights')
  const text = hot ? `${what} ${percent(ratio)}` : what
  return (
    <button
      type="button"
      className="histo-clip"
      data-side={side}
      data-hot={hot || undefined}
      aria-pressed={on}
      aria-label={`${t('넘침 경고', 'Clipping warning')} · ${text}`}
      data-tip={`${text} · ${t('넘침 경고', 'Clipping warning')} (J)`}
      disabled={disabled}
      onClick={() => editor().toggleFlag('clipWarn')}
    >
      <svg viewBox="0 0 10 10" aria-hidden="true" focusable="false">
        <path d="M5 1.8 8.8 8.2H1.2z" />
      </svg>
    </button>
  )
}

export function Histogram() {
  const hist = useEditor((s) => s.histogram)
  const clipWarn = useEditor((s) => s.flags.clipWarn)
  const ref = useRef<HTMLCanvasElement>(null)
  const latest = useRef(hist)
  const frame = useRef(0)
  latest.current = hist

  const schedule = (): void => {
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      if (ref.current) paint(ref.current, latest.current)
    })
  }

  useEffect(schedule, [hist])

  // 칸 크기가 바뀌면 다시
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ro = new ResizeObserver(schedule)
    ro.observe(canvas)
    return () => {
      ro.disconnect()
      if (frame.current) cancelAnimationFrame(frame.current)
      frame.current = 0
    }
    // 한 번만
  }, [])

  const empty = !hist || hist.total === 0
  return (
    <div className="histo">
      <canvas ref={ref} role="img" aria-label={t('히스토그램', 'Histogram')} />
      <ClipMark side="low" ratio={hist?.clipLow ?? 0} on={clipWarn} disabled={empty} />
      <ClipMark side="high" ratio={hist?.clipHigh ?? 0} on={clipWarn} disabled={empty} />
    </div>
  )
}
