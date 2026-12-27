// 조정 탭 공통: 슬라이더 · 한 줄 틀 · 색 띠
import type { ReactNode } from 'react'
import { useEditor, type Doc, type EditorState } from '../../../state'
import { ParamSlider } from '../../kit'

export const currentDoc = (s: EditorState): Doc | null => s.docs.find((d) => d.id === s.currentId) ?? null

export const useHasDoc = (): boolean => useEditor((s) => s.currentId !== null)

/** 지금 문서가 선형 RAW 인가 */
export const useIsRaw = (): boolean =>
  useEditor((s) => {
    const d = currentDoc(s)
    return !!d && d.kind === 'raw' && d.linearSource
  })

/** 조정 탭 슬라이더 = kit 의 묶인 슬라이더 */
export const AdjSlider = ParamSlider

/** 이름 칸 + 조작 칸 한 줄(슬라이더와 같은 칸 나눔) */
export function AdjRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="adj-row">
      <span className="adj-row-label">{label}</span>
      <div className="adj-row-main">{children}</div>
    </div>
  )
}

/** 구역 안 작은 제목 */
export function AdjGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="adj-group" role="group" aria-label={title}>
      <h3 className="adj-group-title">{title}</h3>
      {children}
    </div>
  )
}

const hsl = (h: number, s: number, l: number): string => `hsl(${((h % 360) + 360) % 360} ${s}% ${l}%)`

/** 색상 띠: 그 색에서 양옆으로 span 도 */
export const hueTrack = (center: number, span: number): string =>
  `linear-gradient(to right, ${hsl(center - span, 62, 52)}, ${hsl(center, 62, 52)}, ${hsl(center + span, 62, 52)})`

/** 채도 띠: 회색 → 그 색 */
export const satTrack = (hue: number): string => `linear-gradient(to right, ${hsl(hue, 4, 48)}, ${hsl(hue, 78, 52)})`

/** 밝기 띠: 그 색의 어두운 쪽 → 밝은 쪽 */
export const lumTrack = (hue: number): string => `linear-gradient(to right, ${hsl(hue, 55, 16)}, ${hsl(hue, 62, 50)}, ${hsl(hue, 70, 84)})`

export const HUE_WHEEL_TRACK = `linear-gradient(to right, ${[0, 60, 120, 180, 240, 300, 360].map((h) => hsl(h, 62, 52)).join(', ')})`

/** 색온도 띠: 차갑게 → 따뜻하게 */
export const TEMP_TRACK = 'linear-gradient(to right, #4a7fd6, #c9c9cf, #e8b04a)'
/** 색조 띠: 초록 → 자홍 */
export const TINT_TRACK = 'linear-gradient(to right, #56b36a, #c9c9cf, #c964c0)'
