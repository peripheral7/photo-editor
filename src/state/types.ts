// 화면 상태 규격 — 스토어 · 패널 · 오버레이가 같이 쓴다
import type { DecodeProgress, EditParams, ImageMeta, ImageStats, LocalText } from '../core/types'

export type Tool = 'none' | 'crop' | 'mask' | 'wbpick'
export type PanelTab = 'auto' | 'looks' | 'adjust' | 'crop' | 'mask'
export type DialogId = 'export' | 'presets' | 'shortcuts'
export type DocStatus = 'queued' | 'loading' | 'preview' | 'ready' | 'error'

/** 기록 · 알림에 쓰는 글. 문자열이면 두 언어에 같은 글 */
export type Label = string | LocalText

/**
 * 자동조정 상태. before = 자동이 바꾼 경로의 바꾸기 전 값(다른 컨셉 · 세기로 다시 걸 때 되돌린다).
 * concept 가 null 이면 자동 없음.
 */
export interface AutoState {
  concept: string | null
  strength: number
  before: Record<string, unknown>
}

export interface HistoryEntry {
  label: LocalText
  params: EditParams
  auto: AutoState
  disabled: string[]
}

export interface Doc {
  id: string
  /** 저장 열쇠: 파일 이름 + 크기 + 수정 시각 */
  key: string
  file: File
  name: string
  meta: ImageMeta | null
  /** 필름스트립 그림 주소(blob:) */
  thumb: string | null
  /** 지금 편집값(끄는 중 값 포함) */
  params: EditParams
  history: HistoryEntry[]
  historyIndex: number
  /** 마지막 기록 뒤에 바뀜 */
  dirty: boolean
  auto: AutoState
  /** 꺼 둔 구역의 경로들(눈 단추). 그릴 때 · 내보낼 때 기본값으로 본다 */
  disabled: string[]
  status: DocStatus
  progress: DecodeProgress | null
  error: LocalText | null
  previewOnly: boolean
  /** 렌더러에 올라간 그림이 선형(RAW)인가 */
  linearSource: boolean
  kind: 'raw' | 'heif' | 'bitmap' | null
  /** 올라간 그림 크기(방향 잡기 전 원본 화소). 아직 없으면 0 */
  width: number
  height: number
  /** analyze() 결과. 전체 디코드 뒤에 생긴다 */
  stats: ImageStats | null
}

/** fit 이면 scale · cx · cy 는 무시하고 창에 맞춘다. scale = 결과 1화소 → 캔버스 화소 */
export interface ViewState {
  fit: boolean
  scale: number
  cx: number
  cy: number
}

/** 보기 창 크기(CSS 화소)와 화소 비율 */
export interface ViewportBox {
  width: number
  height: number
  dpr: number
}

export interface SettingsScope {
  /** 자르기 · 돌리기도 넣기(기본 false) */
  geometry?: boolean
  /** 부분 보정도 넣기(기본 false) */
  masks?: boolean
}

export interface ClipboardEntry {
  params: EditParams
  disabled: string[]
  from: string
}

export interface UserPreset {
  id: string
  name: string
  params: EditParams
  scope: Required<SettingsScope>
  createdAt: number
}

export interface ToastItem {
  id: number
  kind: 'info' | 'ok' | 'error'
  text: string
  action?: { label: string; run: () => void }
}

export interface ValueOptions {
  /** true 면 기록 한 칸(기본 false = 끄는 중) */
  commit?: boolean
  label?: Label
}
