// 기준선 그림 — 자르기 틀(CropOverlay) 안에 놓인다. 손짓은 CropOverlay 가 받는다(두 손가락 · Space 이동을 같이 쓰려고).
// 선 = data-guide(누르면 고름), 고른 선의 끝점 = data-guide-end="id:0|1"(끌어 고침). 좌표는 방향 잡은 그림 0..1 → viewMath.
import type { Pt } from '../../core/geometry'
import type { GuideLine } from '../../auto/upright'
import { t } from '../i18n'
import type { ViewMap } from '../viewMath'
import { useGuideStore, useGuides } from './guideSession'

/** 이보다 짧게 끌면 선으로 치지 않는다(CSS 화소) */
export const GUIDE_MIN_PX = 16

/** 화면에서 세로에 가까우면 세로선 */
export const guideKind = (a: Pt, b: Pt): GuideLine['kind'] => (Math.abs(b.x - a.x) < Math.abs(b.y - a.y) ? 'v' : 'h')

export function GuideLayer({ map, draft }: { map: ViewMap; draft: GuideLine | null }) {
  const guides = useGuides()
  const active = useGuideStore((s) => s.active)
  const lines = guides.map((g) => ({ g, a: map.orientedToScreen({ x: g.x0, y: g.y0 }), b: map.orientedToScreen({ x: g.x1, y: g.y1 }) }))
  const da = draft ? map.orientedToScreen({ x: draft.x0, y: draft.y0 }) : null
  const db = draft ? map.orientedToScreen({ x: draft.x1, y: draft.y1 }) : null
  return (
    <>
      <svg className="guide-lines" width={map.box.width} height={map.box.height} aria-hidden="true">
        {lines.map(({ g, a, b }) => (
          <g key={g.id} data-kind={g.kind} data-active={g.id === active || undefined}>
            <line className="guide-edge" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
            <line className="guide-line" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
            <line className="guide-hit" data-guide={g.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
          </g>
        ))}
        {draft && da && db && (
          <g data-kind={draft.kind} data-active="">
            <line className="guide-edge" x1={da.x} y1={da.y} x2={db.x} y2={db.y} />
            <line className="guide-line" x1={da.x} y1={da.y} x2={db.x} y2={db.y} />
          </g>
        )}
      </svg>
      {lines.map(({ g, a, b }) =>
        [a, b].map((p, end) => (
          <div
            key={`${g.id}:${end}`}
            className="guide-end"
            data-guide-end={g.id === active ? `${g.id}:${end}` : undefined}
            data-kind={g.kind}
            data-active={g.id === active || undefined}
            style={{ left: p.x, top: p.y }}
            aria-hidden="true"
          />
        )),
      )}
      {guides.length === 0 && !draft && <p className="viewport-chip viewport-chip-top guide-tip">{t('건물 모서리나 수평선을 따라 끌어 주세요.', 'Drag along a building edge or the horizon.')}</p>}
    </>
  )
}
