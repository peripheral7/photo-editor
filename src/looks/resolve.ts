// 편집값 + 필터 → 엔진이 받는 값
import { SLIDERS } from '../core/defaults'
import type { CurvePoint, CurveSet, EditParams, GradeWheel, Look, ResolvedParams } from '../core/types'
import { getLook } from './catalog'

const DEG = Math.PI / 180
const MAX_K = SLIDERS['look.strength'].max / 100
const BAND_MIN = SLIDERS['hsl.*'].min
const BAND_MAX = SLIDERS['hsl.*'].max
const MIX_MIN = SLIDERS['mono.mix.*'].min
const MIX_MAX = SLIDERS['mono.mix.*'].max
const WHEEL_S_MAX = 100
const WHEEL_L_MAX = 100

type Grading = EditParams['grading']
type WheelKey = 'shadows' | 'midtones' | 'highlights' | 'global'
const WHEEL_KEYS: readonly WheelKey[] = ['shadows', 'midtones', 'highlights', 'global']

interface Term {
  key: string
  v: number
  min: number
  max: number
}

// 바퀴 = 색 벡터(x, y) + 밝기
interface WheelTerm {
  key: WheelKey
  x: number
  y: number
  l: number
}

// 필터 하나를 더하기 좋은 꼴로 풀어 둔 것
interface Compiled {
  wb: Term[] | null
  light: Term[] | null
  presence: Term[] | null
  detail: Term[] | null
  effects: Term[] | null
  gradingFlat: Term[] | null
  wheels: WheelTerm[] | null
  hue: number[] | null
  sat: number[] | null
  lum: number[] | null
  monoOn: boolean
  monoMix: number[] | null
  curve: CurveSet | null
}

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x)

function flatTerms(section: string, src: unknown): Term[] | null {
  if (src === null || typeof src !== 'object') return null
  const out: Term[] = []
  for (const [key, v] of Object.entries(src as Record<string, unknown>)) {
    const spec = SLIDERS[`${section}.${key}`]
    if (!spec || typeof v !== 'number' || !Number.isFinite(v) || v === 0) continue
    out.push({ key, v, min: spec.min, max: spec.max })
  }
  return out.length ? out : null
}

function bandTerms(src: unknown): number[] | null {
  if (!Array.isArray(src)) return null
  const out: number[] = []
  let any = false
  for (let i = 0; i < 8; i++) {
    const v = typeof src[i] === 'number' && Number.isFinite(src[i]) ? (src[i] as number) : 0
    if (v !== 0) any = true
    out.push(v)
  }
  return any ? out : null
}

function wheelTerms(src: unknown): WheelTerm[] | null {
  if (src === null || typeof src !== 'object') return null
  const out: WheelTerm[] = []
  for (const key of WHEEL_KEYS) {
    const w = (src as Record<string, Partial<GradeWheel> | undefined>)[key]
    if (!w) continue
    const s = w.s ?? 0
    const h = (w.h ?? 0) * DEG
    const l = w.l ?? 0
    if (s === 0 && l === 0) continue
    out.push({ key, x: s * Math.cos(h), y: s * Math.sin(h), l })
  }
  return out.length ? out : null
}

const identityPoints = (): CurvePoint[] => [
  [0, 0],
  [1, 1],
]

// 끝점(0 · 1)을 채워 항등과 섞어도 양 끝이 어긋나지 않게
function normPoints(src: unknown): CurvePoint[] {
  if (!Array.isArray(src)) return identityPoints()
  const pts: CurvePoint[] = []
  for (const p of src) {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue
    pts.push([clamp(p[0], 0, 1), clamp(p[1], 0, 1)])
  }
  pts.sort((a, b) => a[0] - b[0])
  const out = pts.filter((p, i) => i === 0 || p[0] - pts[i - 1][0] > 1e-5)
  if (out.length === 0) return identityPoints()
  if (out[0][0] > 0) out.unshift([0, out[0][1]])
  if (out[out.length - 1][0] < 1) out.push([1, out[out.length - 1][1]])
  return out
}

const isIdentity = (pts: CurvePoint[]): boolean => pts.every((p) => p[0] === p[1])

function curveTerms(src: unknown): CurveSet | null {
  if (src === null || typeof src !== 'object') return null
  const c = src as Record<string, unknown>
  const set: CurveSet = { rgb: normPoints(c.rgb), r: normPoints(c.r), g: normPoints(c.g), b: normPoints(c.b) }
  return isIdentity(set.rgb) && isIdentity(set.r) && isIdentity(set.g) && isIdentity(set.b) ? null : set
}

function compile(look: Look): Compiled {
  const p = look.patch as Record<string, unknown>
  const hsl = (p.hsl ?? {}) as Record<string, unknown>
  const mono = (p.mono ?? {}) as Record<string, unknown>
  return {
    wb: flatTerms('wb', p.wb),
    light: flatTerms('light', p.light),
    presence: flatTerms('presence', p.presence),
    detail: flatTerms('detail', p.detail),
    effects: flatTerms('effects', p.effects),
    gradingFlat: flatTerms('grading', p.grading),
    wheels: wheelTerms(p.grading),
    hue: bandTerms(hsl.hue),
    sat: bandTerms(hsl.sat),
    lum: bandTerms(hsl.lum),
    monoOn: mono.on === true,
    monoMix: bandTerms(mono.mix),
    curve: curveTerms(p.curve),
  }
}

const compiled = new WeakMap<Look, Compiled>()

function compiledOf(look: Look): Compiled {
  let c = compiled.get(look)
  if (!c) {
    c = compile(look)
    compiled.set(look, c)
  }
  return c
}

function addFlat<T extends object>(user: T, terms: Term[] | null, k: number): T {
  if (!terms) return user
  const out = { ...user } as Record<string, number>
  for (let i = 0; i < terms.length; i++) {
    const t = terms[i]
    out[t.key] = clamp(out[t.key] + t.v * k, t.min, t.max)
  }
  return out as T
}

function addBands(user: number[], add: number[] | null, k: number, lo: number, hi: number): number[] {
  if (!add) return user
  const out = new Array<number>(8)
  for (let i = 0; i < 8; i++) out[i] = clamp((user[i] ?? 0) + add[i] * k, lo, hi)
  return out
}

// 색은 벡터로 더한다(반대색끼리는 지워진다)
function addWheel(u: GradeWheel, w: WheelTerm, k: number): GradeWheel {
  let h = u.h
  let s = u.s
  if (w.x !== 0 || w.y !== 0) {
    const a = u.h * DEG
    const x = u.s * Math.cos(a) + w.x * k
    const y = u.s * Math.sin(a) + w.y * k
    s = Math.min(WHEEL_S_MAX, Math.hypot(x, y))
    if (s > 1e-6) {
      h = Math.atan2(y, x) / DEG
      if (h < 0) h += 360
      if (h >= 360) h = 0
    } else {
      s = 0
    }
  }
  return { h, s, l: clamp(u.l + w.l * k, -WHEEL_L_MAX, WHEEL_L_MAX) }
}

function addGrading(u: Grading, c: Compiled, k: number): Grading {
  if (!c.wheels && !c.gradingFlat) return u
  const out: Grading = c.gradingFlat ? addFlat(u, c.gradingFlat, k) : { ...u }
  if (c.wheels) for (let i = 0; i < c.wheels.length; i++) out[c.wheels[i].key] = addWheel(u[c.wheels[i].key], c.wheels[i], k)
  return out
}

// 항등과 섞기. 100 을 넘기면 더 밀되 뒤집히지 않게
function blendPoints(pts: CurvePoint[], k: number): CurvePoint[] {
  const out = new Array<CurvePoint>(pts.length)
  let prev = 0
  for (let i = 0; i < pts.length; i++) {
    const x = pts[i][0]
    let y = clamp(x + (pts[i][1] - x) * k, 0, 1)
    if (k > 1 && y < prev) y = prev
    prev = y
    out[i] = [x, y]
  }
  return out
}

// 같은 필터 · 같은 세기면 같은 곡선 객체(엔진이 바뀜을 가려내기 쉽게)
let curveMemo: { look: Look; k: number; set: CurveSet } | null = null

function lookCurve(look: Look, c: Compiled, k: number): CurveSet | null {
  if (!c.curve) return null
  if (k === 1) return c.curve
  if (curveMemo && curveMemo.look === look && curveMemo.k === k) return curveMemo.set
  const set: CurveSet = { rgb: blendPoints(c.curve.rgb, k), r: blendPoints(c.curve.r, k), g: blendPoints(c.curve.g, k), b: blendPoints(c.curve.b, k) }
  curveMemo = { look, k, set }
  return set
}

let listMemo: { user: CurveSet; look: CurveSet | null; list: CurveSet[] } | null = null

function curveList(user: CurveSet, look: CurveSet | null): CurveSet[] {
  if (listMemo && listMemo.user === user && listMemo.look === look) return listMemo.list
  const list = look ? [user, look] : [user]
  listMemo = { user, look, list }
  return list
}

/**
 * 편집값에 필터를 섞어 엔진용 값으로. 필터 값 × 세기/100 을 더하고 범위로 자른다.
 * 필터가 건드리지 않는 구역은 편집값의 객체를 그대로 넘긴다.
 */
export function resolveParams(p: EditParams, ctx: { linearSource: boolean }): ResolvedParams {
  const base = p.profile.base === 'auto' ? (ctx.linearSource ? 'standard' : 'none') : p.profile.base
  const lutStrength = p.lut.id ? clamp(p.lut.strength / 100, 0, 1) || 0 : 0
  const look = p.look.id ? getLook(p.look.id) : undefined
  const k = look ? clamp(p.look.strength / 100, 0, MAX_K) : 0

  if (!look || !(k > 0)) {
    return {
      v: p.v,
      wb: p.wb,
      light: p.light,
      presence: p.presence,
      hsl: p.hsl,
      grading: p.grading,
      mono: p.mono,
      detail: p.detail,
      effects: p.effects,
      geometry: p.geometry,
      masks: p.masks,
      lut: p.lut,
      base,
      curves: curveList(p.curve, null),
      monoAmount: p.mono.on ? 1 : 0,
      lutStrength,
    }
  }

  const c = compiledOf(look)
  const hsl =
    c.hue || c.sat || c.lum
      ? {
          hue: addBands(p.hsl.hue, c.hue, k, BAND_MIN, BAND_MAX),
          sat: addBands(p.hsl.sat, c.sat, k, BAND_MIN, BAND_MAX),
          lum: addBands(p.hsl.lum, c.lum, k, BAND_MIN, BAND_MAX),
        }
      : p.hsl
  const monoAmount = p.mono.on ? 1 : c.monoOn ? Math.min(1, k) : 0
  const mono = c.monoMix || (c.monoOn && !p.mono.on) ? { on: monoAmount > 0, mix: addBands(p.mono.mix, c.monoMix, k, MIX_MIN, MIX_MAX) } : p.mono

  return {
    v: p.v,
    wb: addFlat(p.wb, c.wb, k),
    light: addFlat(p.light, c.light, k),
    presence: addFlat(p.presence, c.presence, k),
    hsl,
    grading: addGrading(p.grading, c, k),
    mono,
    detail: addFlat(p.detail, c.detail, k),
    effects: addFlat(p.effects, c.effects, k),
    geometry: p.geometry,
    masks: p.masks,
    lut: p.lut,
    base,
    curves: curveList(p.curve, lookCurve(look, c, k)),
    monoAmount,
    lutStrength,
  }
}
