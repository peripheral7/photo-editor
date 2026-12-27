// 필터 목록 — 값은 data/ 의 묶음별 자료 표
import type { LocalText, Look, LookGroup } from '../core/types'
import { BASIC } from './data/basic'
import { CINEMA } from './data/cinema'
import { FILM } from './data/film'
import { MONO } from './data/mono'
import { MOOD } from './data/mood'
import { FOOD, LANDSCAPE, PORTRAIT } from './data/subject'
import { VINTAGE } from './data/vintage'

export const LOOK_GROUPS: { id: LookGroup; name: LocalText }[] = [
  { id: 'basic', name: { ko: '기본', en: 'Basic' } },
  { id: 'film', name: { ko: '필름', en: 'Film' } },
  { id: 'cinema', name: { ko: '시네마', en: 'Cinema' } },
  { id: 'vintage', name: { ko: '빈티지', en: 'Vintage' } },
  { id: 'mood', name: { ko: '무드', en: 'Mood' } },
  { id: 'portrait', name: { ko: '인물', en: 'Portrait' } },
  { id: 'landscape', name: { ko: '풍경', en: 'Landscape' } },
  { id: 'food', name: { ko: '음식', en: 'Food' } },
  { id: 'mono', name: { ko: '흑백', en: 'B&W' } },
]

/** 묶음 순서대로 */
export const LOOKS: Look[] = [...BASIC, ...FILM, ...CINEMA, ...VINTAGE, ...MOOD, ...PORTRAIT, ...LANDSCAPE, ...FOOD, ...MONO]

const BY_ID = new Map<string, Look>(LOOKS.map((l) => [l.id, l]))

export function getLook(id: string | null): Look | undefined {
  return id ? BY_ID.get(id) : undefined
}
