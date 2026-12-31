import { defaultMask, defaultParams, IDENTITY_CURVE } from './defaults'
import { PERSP_MAX } from './geometry'
import { MAX_MASKS, MAX_REDACT, REDACT_COLORS, REDACT_MODES, type CurvePoint, type EditParams, type LocalMask, type RedactItem } from './types'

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

const unit = (v: unknown, def: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : def)

/** 가리기 목록: 모양이 틀린 것은 버리고 네모는 그림 안으로 */
export function sanitizeRedact(input: unknown): RedactItem[] {
  if (!Array.isArray(input)) return []
  const out: RedactItem[] = []
  for (const raw of input) {
    if (raw === null || typeof raw !== 'object' || out.length >= MAX_REDACT) continue
    const r = raw as Record<string, unknown>
    if (typeof r.id !== 'string' || !r.id) continue
    const x = unit(r.x, 0)
    const y = unit(r.y, 0)
    const w = Math.min(unit(r.w, 0), 1 - x)
    const h = Math.min(unit(r.h, 0), 1 - y)
    if (!(w > 0) || !(h > 0)) continue
    out.push({
      id: r.id,
      on: r.on !== false,
      mode: (REDACT_MODES as readonly unknown[]).includes(r.mode) ? (r.mode as RedactItem['mode']) : 'fill',
      x,
      y,
      w,
      h,
      strength: typeof r.strength === 'number' && Number.isFinite(r.strength) ? Math.min(100, Math.max(0, r.strength)) : 50,
      color: (REDACT_COLORS as readonly unknown[]).includes(r.color) ? (r.color as RedactItem['color']) : 'black',
    })
  }
  return out
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** 곡선 점: 0..1 안의 두 수만, x 오름차순. 점이 둘이 안 되면 곧은 선 */
function sanitizeCurve(input: unknown): CurvePoint[] {
  const pts = (Array.isArray(input) ? input : [])
    .filter((p): p is number[] => Array.isArray(p) && isNum(p[0]) && isNum(p[1]))
    .map((p): CurvePoint => [unit(p[0], 0), unit(p[1], 0)])
    .sort((a, b) => a[0] - b[0])
  return pts.length >= 2 ? pts : IDENTITY_CURVE.map((p): CurvePoint => [p[0], p[1]])
}

/** 부분 보정 목록: 모양이 틀린 것은 버리고 빠진 값은 기본값으로 */
function sanitizeMasks(input: unknown): LocalMask[] {
  if (!Array.isArray(input)) return []
  const out: LocalMask[] = []
  for (const raw of input) {
    if (raw === null || typeof raw !== 'object' || out.length >= MAX_MASKS) continue
    const m = raw as Record<string, unknown>
    if (typeof m.id !== 'string' || !m.id || (m.type !== 'linear' && m.type !== 'radial')) continue
    const fill = <T extends object>(def: T, src: Record<string, unknown>): T =>
      Object.fromEntries(Object.entries(def).map(([k, d]) => [k, typeof src[k] === typeof d && (typeof d !== 'number' || isNum(src[k])) && typeof d !== 'object' ? src[k] : d])) as T
    const def = defaultMask(m.type, m.id)
    const adj = m.adj !== null && typeof m.adj === 'object' ? (m.adj as Record<string, unknown>) : {}
    out.push({ ...fill(def, m), adj: fill(def.adj, adj) })
  }
  return out
}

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
  out.masks = sanitizeMasks(out.masks)
  for (const k of ['rgb', 'r', 'g', 'b'] as const) out.curve[k] = sanitizeCurve(out.curve[k])
  out.redact = sanitizeRedact(out.redact)
  // 원근은 한계 안으로(옛 저장본에는 없어 기본값 0 이 들어온다)
  out.geometry.vertical = Math.min(PERSP_MAX, Math.max(-PERSP_MAX, out.geometry.vertical))
  out.geometry.horizontal = Math.min(PERSP_MAX, Math.max(-PERSP_MAX, out.geometry.horizontal))
  if (![0, 1, 2, 3].includes(out.geometry.rotate90)) out.geometry.rotate90 = 0
  if (!(out.geometry.crop.w > 0) || !(out.geometry.crop.h > 0)) out.geometry.crop = { x: 0, y: 0, w: 1, h: 1 }
  return out
}
