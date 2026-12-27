// 흰색 고르기(스포이드) — 도구가 'wbpick' 일 때 보기 창의 .viewport-overlay 안에 놓인다. props 없음.
//
// 십자 커서 + 커서 옆 돋보기. 누른 자리의 원본 색(renderer.sampleSource, 방향 잡은 그림 좌표)을 solveWb 로 무채색이 되게 하고 도구를 끝낸다.
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { solveWb } from '../../core/color'
import type { Pt } from '../../core/geometry'
import { editor } from '../../state'
import { t } from '../i18n'
import { currentViewMap } from '../viewMath'
import '../../styles/wbpick.css'

/** 돋보기 한 변(CSS 화소) · 보여 줄 화면 화소 수 · 커서에서 떨어진 거리 */
const LOUPE = 96
const LOUPE_CELLS = 12
const LOUPE_GAP = 20
/** 이보다 어두우면 색을 믿을 수 없다(선형값) */
const TOO_DARK = 1e-4

const inImage = (o: Pt): boolean => o.x >= 0 && o.x <= 1 && o.y >= 0 && o.y <= 1

export function WbPickOverlay() {
  const [at, setAt] = useState<{ p: Pt; inside: boolean; touch: boolean } | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const raf = useRef(0)

  useEffect(() => () => cancelAnimationFrame(raf.current), [])

  // 렌더러가 그린 바로 그 프레임에 캔버스에서 옮겨 그린다(프레임이 지나면 그리기 버퍼가 비워진다)
  const drawLoupe = (p: Pt): void => {
    const r = editor().getRenderer()
    if (!r) return
    r.requestRender()
    cancelAnimationFrame(raf.current)
    raf.current = requestAnimationFrame(() => {
      const ctx = canvasRef.current?.getContext('2d')
      if (!ctx) return
      const { dpr } = currentViewMap().box
      ctx.imageSmoothingEnabled = false
      ctx.clearRect(0, 0, LOUPE, LOUPE)
      ctx.drawImage(r.canvas, Math.round(p.x * dpr - LOUPE_CELLS / 2), Math.round(p.y * dpr - LOUPE_CELLS / 2), LOUPE_CELLS, LOUPE_CELLS, 0, 0, LOUPE, LOUPE)
    })
  }

  const track = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const m = currentViewMap()
    const p = m.fromClient(e)
    const inside = inImage(m.screenToOriented(p))
    setAt({ p, inside, touch: e.pointerType !== 'mouse' })
    if (inside) drawLoupe(p)
  }

  const pick = (e: { clientX: number; clientY: number }): void => {
    const s = editor()
    const m = currentViewMap()
    const o = m.screenToOriented(m.fromClient(e))
    const r = s.getRenderer()
    if (!r || !inImage(o)) return
    // 엔진이 누른 자리 둘레를 넓게(긴 변의 일정 몫) 평균해 준다
    const rgb = r.sampleSource(o.x, o.y)
    if (Math.max(rgb[0], rgb[1], rgb[2]) < TOO_DARK) {
      s.toast(t('너무 어두운 곳이에요. 조금 더 밝은 회색을 눌러 주세요.', 'That spot is too dark. Pick a brighter gray.'), 'info')
      return
    }
    const wb = solveWb(rgb)
    s.update((p) => ({ ...p, wb }))
    s.commit({ ko: '흰색 고르기', en: 'Pick white' })
    s.setTool('none')
  }

  // 돋보기는 커서 오른쪽 아래(터치는 손가락 위), 창 밖으로 나가면 반대쪽
  const box = currentViewMap().box
  let left = 0
  let top = 0
  if (at) {
    left = at.p.x + LOUPE_GAP
    top = at.touch ? at.p.y - LOUPE - LOUPE_GAP * 2 : at.p.y + LOUPE_GAP
    if (left + LOUPE > box.width - 4) left = at.p.x - LOUPE_GAP - LOUPE
    if (top + LOUPE > box.height - 4) top = at.p.y - LOUPE_GAP - LOUPE
    if (top < 4) top = at.p.y + LOUPE_GAP * 2
  }

  return (
    <div
      className="wb-pick"
      role="button"
      tabIndex={-1}
      aria-label={t('무채색이어야 할 곳을 누르세요', 'Click something that should be neutral')}
      data-outside={(at && !at.inside) || undefined}
      onPointerDown={track}
      onPointerMove={track}
      onPointerLeave={() => setAt(null)}
      onPointerCancel={() => setAt(null)}
      onClick={pick}
    >
      <p className="viewport-chip viewport-chip-top">{t('회색이나 흰색이어야 할 곳을 누르세요', 'Click something that should be gray or white')}</p>
      <div className="wb-loupe" style={{ left, top }} hidden={!at || !at.inside} aria-hidden="true">
        <canvas ref={canvasRef} width={LOUPE} height={LOUPE} />
      </div>
    </div>
  )
}
