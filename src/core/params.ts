import { defaultParams } from './defaults'
import { PERSP_MAX } from './geometry'
import type { EditParams } from './types'

export const cloneParams = (p: EditParams): EditParams => structuredClone(p)

/** 'light.exposure' · 'hsl.sat.3' 같은 경로로 읽기 */
export function getAt(obj: unknown, path: string): unknown {
  let cur: unknown = obj
  for (const key of path.split('.')) {
    if (cur == null) return undefined
    cur = (cur as Record<string, unknown>)[key]
  }
  return cur
}

/** 경로의 값을 바꾼 새 객체(바뀐 가지만 복사) */
export function setAt<T>(obj: T, path: string, value: unknown): T {
  const keys = path.split('.')
  const walk = (cur: unknown, i: number): unknown => {
    if (i === keys.length) return value
    const key = keys[i]
    if (Array.isArray(cur)) {
      const next = cur.slice()
      next[Number(key)] = walk(cur[Number(key)], i + 1)
      return next
    }
    const rec = (cur ?? {}) as Record<string, unknown>
    return { ...rec, [key]: walk(rec[key], i + 1) }
  }
  return walk(obj, 0) as T
}

export const paramsEqual = (a: EditParams, b: EditParams): boolean => JSON.stringify(a) === JSON.stringify(b)

/** 저장본 · 붙여넣기 · 불러온 JSON 을 지금 모양으로 맞춘다(모르는 키는 버리고 빠진 키는 기본값) */
export function sanitizeParams(input: unknown): EditParams {
  const base = defaultParams()
  const merge = (def: unknown, src: unknown): unknown => {
    if (Array.isArray(def)) {
      if (!Array.isArray(src)) return def
      // 고정 길이 숫자 배열(8칸)은 길이를 맞추고, 그 밖(곡선 점 · 부분 보정)은 그대로 받는다
      if (def.length > 0 && typeof def[0] === 'number') return def.map((d, i) => (typeof src[i] === 'number' && Number.isFinite(src[i]) ? src[i] : d))
      return structuredClone(src)
    }
    if (def !== null && typeof def === 'object') {
      const out: Record<string, unknown> = {}
      const s = src !== null && typeof src === 'object' ? (src as Record<string, unknown>) : {}
      for (const [k, v] of Object.entries(def as Record<string, unknown>)) out[k] = merge(v, s[k])
      return out
    }
    if (src === undefined || src === null) return typeof def === 'object' ? (src ?? def) : src === null && def === null ? null : (src ?? def)
    if (def === null) return typeof src === 'string' ? src : null
    return typeof src === typeof def && (typeof src !== 'number' || Number.isFinite(src)) ? src : def
  }
  const out = merge(base, input) as EditParams
  out.v = 1
  if (!Array.isArray(out.masks)) out.masks = []
  // 원근은 한계 안으로(옛 저장본에는 없어 기본값 0 이 들어온다)
  out.geometry.vertical = Math.min(PERSP_MAX, Math.max(-PERSP_MAX, out.geometry.vertical))
  out.geometry.horizontal = Math.min(PERSP_MAX, Math.max(-PERSP_MAX, out.geometry.horizontal))
  return out
}
