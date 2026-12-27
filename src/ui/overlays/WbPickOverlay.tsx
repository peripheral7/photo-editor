// 흰색 고르기(스포이드) — 임시 부품(2차에서 채운다: 확대경 · 고른 색 미리 보기). 이 파일 이름 · 내보내는 이름(WbPickOverlay)은 그대로 둔다.
//
// props: 없음. 도구가 'wbpick' 일 때 보기 창의 .viewport-overlay 안에 놓인다
// 좌표   map.screenToOriented(map.fromClient(e)) → 방향 잡은 그림 0..1
// 읽기   editor().getRenderer()?.sampleSource(u, v) → 원본 선형 RGB(화이트밸런스 전)
// 쓰기   core/color 의 solveWb(rgb) → editor().update(wb) → commit · 끝나면 editor().setTool('none')
import { solveWb } from '../../core/color'
import { editor } from '../../state'
import { t } from '../i18n'
import { useViewMap } from '../viewMath'

export function WbPickOverlay() {
  const map = useViewMap()
  return (
    <div
      className="wbpick"
      role="button"
      tabIndex={-1}
      aria-label={t('무채색이어야 할 곳을 누르세요', 'Click something that should be neutral')}
      onClick={(e) => {
        const o = map.screenToOriented(map.fromClient(e))
        const r = editor().getRenderer()
        if (!r || o.x < 0 || o.x > 1 || o.y < 0 || o.y > 1) return
        const wb = solveWb(r.sampleSource(o.x, o.y))
        editor().update((p) => ({ ...p, wb }))
        editor().commit(t('흰색 고르기', 'Pick white'))
        editor().setTool('none')
      }}
    >
      <p className="viewport-chip viewport-chip-top">{t('회색이나 흰색이어야 할 곳을 누르세요', 'Click something that should be gray or white')}</p>
    </div>
  )
}
