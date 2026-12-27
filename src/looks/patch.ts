// 자동조정 결과를 편집값에 넣기 — 더하기가 아니라 바꿔 넣기
import { SLIDERS } from '../core/defaults'
import type { CurvePoint, EditParams, TonePart, TonePatch } from '../core/types'

const SECTIONS: readonly (keyof TonePart)[] = ['wb', 'light', 'presence', 'curve', 'hsl', 'grading', 'mono', 'detail', 'effects']

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x)

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

// 경로에 맞는 범위로 자르기. 모르는 경로는 그대로
function fit(path: string, v: number): number {
  const spec = SLIDERS[path]
  if (spec) return clamp(v, spec.min, spec.max)
  if (path.startsWith('hsl.')) return clamp(v, SLIDERS['hsl.*'].min, SLIDERS['hsl.*'].max)
  if (path.startsWith('mono.mix')) return clamp(v, SLIDERS['mono.mix.*'].min, SLIDERS['mono.mix.*'].max)
  if (path.startsWith('grading.')) {
    if (path.endsWith('.h')) return ((v % 360) + 360) % 360
    if (path.endsWith('.s')) return clamp(v, 0, 100)
    if (path.endsWith('.l')) return clamp(v, -100, 100)
  }
  return v
}

function curvePoints(src: unknown[]): CurvePoint[] | null {
  const pts: CurvePoint[] = []
  for (const p of src) {
    if (!Array.isArray(p) || !isNum(p[0]) || !isNum(p[1])) return null
    pts.push([clamp(p[0], 0, 1), clamp(p[1], 0, 1)])
  }
  if (pts.length < 2) return null
  return pts.sort((a, b) => a[0] - b[0])
}

function merge(cur: unknown, src: unknown, path: string): unknown {
  if (src === undefined) return cur
  if (Array.isArray(cur)) {
    if (!Array.isArray(src)) return cur
    // 8칸 숫자 배열은 칸마다, 곡선 점은 통째로
    if (path.startsWith('curve.')) return curvePoints(src) ?? cur
    return cur.map((c, i) => (isNum(src[i]) ? fit(`${path}.${i}`, src[i]) : c))
  }
  if (cur !== null && typeof cur === 'object') {
    if (src === null || typeof src !== 'object' || Array.isArray(src)) return cur
    const base = cur as Record<string, unknown>
    const out: Record<string, unknown> = { ...base }
    for (const [key, v] of Object.entries(src as Record<string, unknown>)) {
      if (key in base) out[key] = merge(base[key], v, `${path}.${key}`)
    }
    return out
  }
  if (typeof cur === 'number') return isNum(src) ? fit(path, src) : cur
  if (typeof cur === 'boolean') return typeof src === 'boolean' ? src : cur
  return cur
}

/**
 * patch 에 있는 키만 그 값으로 바꾼 새 편집값. 없는 키 · 기하 · 부분 보정 · 필터 · LUT 는 그대로.
 * 값은 슬라이더 범위로 자르고, 숫자가 아닌 값 · 모르는 키는 버린다.
 */
export function applyPatch(p: EditParams, patch: TonePatch): EditParams {
  const out: EditParams = { ...p }
  const src = (patch ?? {}) as Record<string, unknown>
  const write = out as unknown as Record<string, unknown>
  for (const sec of SECTIONS) {
    const v = src[sec]
    if (v === null || typeof v !== 'object') continue
    write[sec] = merge(p[sec], v, sec)
  }
  return out
}
