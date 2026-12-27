// 부분 보정 손잡이 — 임시 부품(2차에서 채운다: 선형 두 점 · 원형 중심/반지름/기울기 끌기). 이 파일 이름 · 내보내는 이름(MaskOverlay)은 그대로 둔다.
//
// props: 없음. 도구가 'mask' 일 때 보기 창의 .viewport-overlay 안에 놓인다(pointer-events: none 자리 → 손잡이에만 auto)
// 좌표   const map = useViewMap()  (viewMath.ts) — LocalMask 좌표는 방향 잡은 그림 0..1
//        화면으로: map.orientedToScreen({ x: m.x0, y: m.y0 })    포인터에서: map.screenToOriented(map.fromClient(e))
//        원형 반지름: rx · ry 는 방향 잡은 그림 너비 · 높이 비율 → 화면 길이는 중심과 (x0 + rx, y0) 을 각각 바꿔 잰다
// 읽기   useValue<LocalMask[]>('masks') · useEditor((s) => s.activeMaskId)
// 쓰기   끄는 중 editor().updateMask(id, { x0, y0, … }) → 놓으면 editor().commit(label) · editor().setActiveMask(id)
//        범위 붉게 보기는 엔진이 그린다: editor().setFlags({ maskOverlay: id | null })
import type { LocalMask } from '../../core/types'
import { editor, useEditor, useValue } from '../../state'
import { t } from '../i18n'
import { useViewMap } from '../viewMath'

export function MaskOverlay() {
  const masks = useValue<LocalMask[]>('masks')
  const activeId = useEditor((s) => s.activeMaskId)
  const map = useViewMap()
  return (
    <>
      {masks.map((m, i) => {
        const p = map.orientedToScreen({ x: m.x0, y: m.y0 })
        return (
          <button
            key={m.id}
            type="button"
            className="mask-pin"
            style={{ left: p.x, top: p.y }}
            aria-pressed={m.id === activeId}
            aria-label={t(`부분 보정 ${i + 1}`, `Mask ${i + 1}`)}
            onClick={() => editor().setActiveMask(m.id)}
          />
        )
      })}
    </>
  )
}
