// 스토어에 넣기: 불러온 편집값으로 바꾸기 · 불러온 프리셋 더하기
import type { EditParams } from '../core/types'
import { editor, useEditor, type Label, type UserPreset } from '../state'
import { idbPut } from '../state/persist'
import { uniquePresetName, type PresetEntry } from './sidecar'

const newId = (): string => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`)

/**
 * 그 문서의 편집값 · 꺼 둔 구역을 통째로 바꾸고 기록 한 칸을 남긴다(자동조정 상태는 지운다).
 * 바뀐 것이 없으면 false
 */
export function replaceEdit(docId: string, params: EditParams, disabled: string[], label: Label): boolean {
  const s = editor()
  if (!s.docs.some((d) => d.id === docId)) return false
  useEditor.setState((st) => ({
    docs: st.docs.map((d) => (d.id === docId ? { ...d, params, disabled: [...disabled], auto: { concept: null, strength: 100, before: {} }, dirty: true } : d)),
  }))
  if (s.activeMaskId && !params.masks.some((m) => m.id === s.activeMaskId)) editor().setActiveMask(null)
  return editor().commit(label, docId)
}

/** 불러온 프리셋을 목록 끝에 더한다(같은 이름은 번호). 더한 것을 돌려준다 */
export function importPresets(entries: PresetEntry[]): UserPreset[] {
  const names = editor().presets.map((p) => p.name)
  const added: UserPreset[] = entries.map((e) => {
    const name = uniquePresetName(e.name, names)
    names.push(name)
    return { id: newId(), name, params: structuredClone(e.params), scope: { geometry: e.scope.geometry, masks: e.scope.masks }, createdAt: e.createdAt }
  })
  if (added.length === 0) return []
  useEditor.setState((st) => ({ presets: [...st.presets, ...added] }))
  for (const p of added) void idbPut('presets', p.id, p)
  return added
}
