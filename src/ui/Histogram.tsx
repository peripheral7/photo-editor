// 히스토그램 — 임시 부품(2차에서 채운다: 채널 고르기, 넘침 표시 단추, 구간을 끌어 노출 · 섀도 바꾸기). 이 파일 이름 · 내보내는 이름(Histogram)은 그대로 둔다.
//
// props: 없음. 패널 맨 위(.panel-top) 안에 놓인다 — 너비는 칸을 따르고 높이는 스스로 정한다
// 읽기   useEditor((s) => s.histogram) → Histogram | null(r · g · b · l 각 256칸, total, clipLow, clipHigh). 보기 창이 그린 뒤 알아서 새로 넣어 준다
//        useEditor((s) => s.flags.clipWarn)
// 쓰기   editor().toggleFlag('clipWarn')
import { useEffect, useRef } from 'react'
import { useEditor } from '../state'
import { t } from './i18n'

const W = 256
const H = 72
const CHANNELS = [
  ['r', '--ch-r'],
  ['g', '--ch-g'],
  ['b', '--ch-b'],
] as const

export function Histogram() {
  const hist = useEditor((s) => s.histogram)
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    ctx.clearRect(0, 0, W, H)
    if (!hist || hist.total === 0) return
    const css = getComputedStyle(canvas)
    // 끝 칸에 몰린 값이 그래프를 납작하게 만들지 않게 안쪽 칸으로 높이를 잡는다
    let peak = 1
    for (const [ch] of CHANNELS) for (let i = 2; i < 254; i++) peak = Math.max(peak, hist[ch][i])
    ctx.globalCompositeOperation = 'lighter'
    for (const [ch, token] of CHANNELS) {
      const bins = hist[ch]
      ctx.fillStyle = css.getPropertyValue(token).trim() || '#888'
      ctx.globalAlpha = 0.72
      ctx.beginPath()
      ctx.moveTo(0, H)
      for (let i = 0; i < 256; i++) ctx.lineTo(i + 0.5, H - Math.min(1, Math.sqrt(bins[i] / peak)) * (H - 2))
      ctx.lineTo(W, H)
      ctx.closePath()
      ctx.fill()
    }
    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = 1
  }, [hist])

  return (
    <div className="histogram" data-clip-low={(hist?.clipLow ?? 0) > 0.001 || undefined} data-clip-high={(hist?.clipHigh ?? 0) > 0.001 || undefined}>
      <canvas ref={ref} width={W} height={H} role="img" aria-label={t('히스토그램', 'Histogram')} />
    </div>
  )
}
