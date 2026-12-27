// 자동조정 걸기 · 켜고 끄기 한 곳 — 자동 탭 · 위 띠 · 단축키가 같이 쓴다
import { getAt, setAt } from '../../core/params'
import type { EditParams } from '../../core/types'
import { docBase, editor, modules, type Doc, type Label } from '../../state'
import { t, tx } from '../i18n'

/** 처음 켤 때의 컨셉 @user */
export const AUTO_DEFAULT_CONCEPT = modules.DEFAULT_CONCEPT
/** 켜고 끄는 글쇠 */
export const AUTO_TOGGLE_KEY = 'Q'

type Effects = EditParams['effects']
const GRAIN_KEYS = ['grain', 'grainSize', 'grainRough', 'grainColor'] as const satisfies readonly (keyof Effects)[]

// 문서별 마지막 컨셉(끈 뒤 다시 켤 때)
const lastConcept = new Map<string, string>()

// 자동이 넣은 값과 다른 그레인 = 사용자가 정한 값
function userGrain(d: Doc): Partial<Effects> | null {
  const fromAuto = d.auto.concept && d.stats ? modules.autoAdjust(d.stats, d.auto.concept, { strength: d.auto.strength, meta: d.meta ?? undefined, linearSource: d.linearSource }).effects : undefined
  const ref: Partial<Effects> = { ...docBase(d).effects, ...fromAuto }
  const keep: Partial<Effects> = {}
  for (const k of GRAIN_KEYS) if (d.params.effects[k] !== ref[k]) Object.assign(keep, { [k]: d.params.effects[k] })
  return Object.keys(keep).length > 0 ? keep : null
}

// 끌 때 남긴 손 조정(문서별) — 다시 켜면 자동 위에 그대로 얹는다
const handKept = new Map<string, Record<string, unknown>>()

function leafPaths(node: unknown, prefix = ''): [string, unknown][] {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return prefix ? [[prefix, node]] : []
  return Object.entries(node as Record<string, unknown>).flatMap(([k, v]) => (v === undefined ? [] : leafPaths(v, prefix ? `${prefix}.${k}` : k)))
}

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b)

// 자동이 걸린 칸 가운데 자동이 넣은 값과 다른 칸 = 사용자가 고친 값
function handEdits(d: Doc): Record<string, unknown> {
  if (!d.auto.concept || !d.stats) return {}
  const patch = modules.autoAdjust(d.stats, d.auto.concept, { strength: d.auto.strength, meta: d.meta ?? undefined, linearSource: d.linearSource })
  // 자동만 건 모습
  let ref = d.params
  for (const [path, value] of Object.entries(d.auto.before)) ref = setAt(ref, path, value)
  ref = modules.applyPatch(ref, patch)
  const out: Record<string, unknown> = {}
  for (const [path] of leafPaths(patch)) {
    const cur = getAt(d.params, path)
    if (!same(cur, getAt(ref, path))) out[path] = structuredClone(cur)
  }
  return out
}

/**
 * 자동은 효과 구역을 통째로 바꾼다 — 사용자가 더한 그레인 · 자동 뒤에 손으로 고친 값은 컨셉 · 세기를 바꾸거나 껐다 켜도 남긴다.
 * commit null = 끄는 중
 */
export function applyAuto(concept: string | null, strength: number | undefined, commit: Label | null): boolean {
  const s = editor()
  const d = s.current()
  const keep = d ? userGrain(d) : null
  let hand: Record<string, unknown> = d ? handEdits(d) : {}
  if (d && !d.auto.concept && concept) {
    // 다시 켬: 끌 때 남긴 값이 그대로면 자동 위에 얹는다
    const was = handKept.get(d.id) ?? {}
    hand = Object.fromEntries(Object.entries(was).filter(([path, value]) => same(getAt(d.params, path), value)))
  }
  if (d?.auto.concept) lastConcept.set(d.id, d.auto.concept)
  if (!s.applyAuto(concept, strength, { commit: false })) return false
  if (d && concept) lastConcept.set(d.id, concept)
  if (d && !concept) handKept.set(d.id, hand)
  const paths = Object.entries(hand)
  if (paths.length > 0) s.update((p) => paths.reduce((acc, [path, value]) => setAt(acc, path, structuredClone(value)), p))
  if (keep) s.update((p) => ({ ...p, effects: { ...p.effects, ...keep } }))
  if (commit !== null) s.commit(commit)
  return true
}

/** 체크를 켜면 걸릴 컨셉 */
export function autoConceptFor(d: Doc | null): string {
  return d?.auto.concept ?? (d ? lastConcept.get(d.id) : undefined) ?? AUTO_DEFAULT_CONCEPT
}

export function conceptName(id: string): string {
  const c = modules.AUTO_CONCEPTS.find((x) => x.id === id)
  return c ? tx(c.name) : id
}

/** 켜기 · 끄기. 기록 한 칸 */
export function toggleAuto(on?: boolean): void {
  const d = editor().current()
  if (!d) return
  const next = on ?? d.auto.concept === null
  if (next === (d.auto.concept !== null)) return
  if (next) {
    const id = autoConceptFor(d)
    applyAuto(id, d.auto.strength, conceptName(id))
  } else {
    applyAuto(null, d.auto.strength, t('자동조정 끔', 'Auto off'))
  }
}
