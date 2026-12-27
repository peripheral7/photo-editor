// 편집값 · 프리셋 파일(JSON) 읽고 쓰기(순수 함수)
import { defaultParams } from '../core/defaults'
import { getAt, sanitizeParams } from '../core/params'
import type { EditParams } from '../core/types'

export const FILE_APP = 'hyeonsangsil'
export const FILE_VERSION = 1
/** 한 파일에서 받는 프리셋 수 */
export const PRESETS_MAX = 200
const NAME_MAX = 40

export interface PresetScope {
  geometry: boolean
  masks: boolean
}

export interface PresetEntry {
  name: string
  params: EditParams
  scope: PresetScope
  createdAt: number
}

export interface EditFile {
  app: typeof FILE_APP
  kind: 'edit'
  v: typeof FILE_VERSION
  /** 원본 파일 이름 */
  file: string
  savedAt: string
  params: EditParams
  /** 꺼 둔 구역 */
  disabled: string[]
}

export interface PresetFile {
  app: typeof FILE_APP
  kind: 'presets'
  v: typeof FILE_VERSION
  savedAt: string
  presets: PresetEntry[]
}

export type SettingsFile = { kind: 'edit'; file: string; params: EditParams; disabled: string[] } | { kind: 'presets'; presets: PresetEntry[] }

/** notJson = JSON 이 아님, unknown = 이 프로그램의 파일이 아님, newer = 더 새 판에서 만든 파일, empty = 쓸 프리셋이 없음 */
export type SettingsFileCode = 'notJson' | 'unknown' | 'newer' | 'empty'

export class SettingsFileError extends Error {
  readonly code: SettingsFileCode
  constructor(code: SettingsFileCode) {
    super(`settings file: ${code}`)
    this.name = 'SettingsFileError'
    this.code = code
  }
}

export function editFile(doc: { name: string; params: EditParams; disabled: string[] }, now = new Date()): EditFile {
  return { app: FILE_APP, kind: 'edit', v: FILE_VERSION, file: doc.name, savedAt: now.toISOString(), params: structuredClone(doc.params), disabled: [...doc.disabled] }
}

export function presetFile(presets: PresetEntry[], now = new Date()): PresetFile {
  return {
    app: FILE_APP,
    kind: 'presets',
    v: FILE_VERSION,
    savedAt: now.toISOString(),
    presets: presets.map((p) => ({ name: p.name, params: structuredClone(p.params), scope: { geometry: !!p.scope.geometry, masks: !!p.scope.masks }, createdAt: p.createdAt })),
  }
}

export const toJson = (file: EditFile | PresetFile): string => `${JSON.stringify(file, null, 2)}\n`

const DEFAULTS = defaultParams()

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

/** 편집값처럼 생겼는가(구역이 하나라도 있다) */
const looksLikeParams = (v: unknown): boolean => isRecord(v) && ['light', 'wb', 'presence', 'effects', 'geometry'].some((k) => isRecord(v[k]))

const cleanDisabled = (v: unknown): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && /^[a-zA-Z][\w.]*$/.test(x) && getAt(DEFAULTS, x) !== undefined))] : []

function cleanPreset(v: unknown, fallbackName: string): PresetEntry | null {
  if (!isRecord(v) || !looksLikeParams(v.params)) return null
  const name = (typeof v.name === 'string' && v.name.trim() ? v.name.trim() : fallbackName).slice(0, NAME_MAX)
  const scope = isRecord(v.scope) ? v.scope : {}
  return {
    name,
    params: sanitizeParams(v.params),
    scope: { geometry: scope.geometry === true, masks: scope.masks === true },
    createdAt: typeof v.createdAt === 'number' && Number.isFinite(v.createdAt) ? v.createdAt : Date.now(),
  }
}

/**
 * 파일 글 → 편집값 또는 프리셋 묶음. 모르는 키는 버리고 빠진 키는 기본값으로 채운다.
 * 못 읽으면 SettingsFileError(code)
 */
export function parseSettingsFile(text: string, fileName = ''): SettingsFile {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    throw new SettingsFileError('notJson')
  }
  if (!isRecord(v)) throw new SettingsFileError('unknown')
  const stem = fileName.replace(/\.[^.]+$/, '') || 'preset'
  // 편집값만 든 맨 JSON 도 받는다
  if (v.app === undefined && looksLikeParams(v)) return { kind: 'edit', file: '', params: sanitizeParams(v), disabled: [] }
  if (v.app !== FILE_APP) throw new SettingsFileError('unknown')
  if (typeof v.v === 'number' && v.v > FILE_VERSION) throw new SettingsFileError('newer')
  if (v.kind === 'edit') {
    if (!looksLikeParams(v.params)) throw new SettingsFileError('unknown')
    return { kind: 'edit', file: typeof v.file === 'string' ? v.file : '', params: sanitizeParams(v.params), disabled: cleanDisabled(v.disabled) }
  }
  if (v.kind === 'presets') {
    const list = Array.isArray(v.presets) ? v.presets : []
    const presets = list
      .slice(0, PRESETS_MAX)
      .map((p, i) => cleanPreset(p, `${stem} ${i + 1}`))
      .filter((p): p is PresetEntry => p !== null)
    if (presets.length === 0) throw new SettingsFileError('empty')
    return { kind: 'presets', presets }
  }
  throw new SettingsFileError('unknown')
}

/** 같은 이름이 있으면 번호를 붙인다: '필름' → '필름 2' */
export function uniquePresetName(name: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map((x) => x.toLowerCase()))
  if (!used.has(name.toLowerCase())) return name
  for (let n = 2; ; n++) {
    const next = `${name.slice(0, NAME_MAX - String(n).length - 1)} ${n}`
    if (!used.has(next.toLowerCase())) return next
  }
}
