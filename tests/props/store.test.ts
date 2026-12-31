// 스토어의 속성 시험: 어떤 차례로 만져도 기록 · 저장이 어긋나지 않는다
import * as fc from 'fast-check'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => new Map<string, unknown>())
/** 켜면 페이지가 닫히는 중처럼 IndexedDB 쓰기가 끊긴다 */
const cut = vi.hoisted(() => ({ on: false }))
vi.mock('../../src/state/persist', () => ({
  idbGet: async (_: string, key: string) => structuredClone(db.get(key)),
  idbPut: async (store: string, key: string, v: unknown) => {
    if (cut.on) return false
    if (store === 'edits') db.set(key, structuredClone(v))
    return true
  },
  idbDelete: async (_: string, key: string) => !cut.on && (db.delete(key), true),
  idbAll: async () => [],
  loadPrefs: () => ({}),
  savePrefs: () => undefined,
}))

import { paramsEqual } from '../../src/core/params'
import { editor, flushSaves } from '../../src/state'

const file = (name: string): File => new File([new Uint8Array([1])], name, { type: 'image/jpeg', lastModified: 1 })
const closeAll = (): void => {
  for (const d of [...editor().docs]) editor().closeDoc(d.id)
}
const exposure = (): number => editor().current()?.params.light.exposure ?? NaN

const local = new Map<string, string>()
vi.stubGlobal('localStorage', { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v), removeItem: (k: string) => void local.delete(k) })

beforeEach(() => {
  cut.on = false
  local.clear()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  closeAll()
  db.clear()
})

type Op = { k: 'drag'; v: number } | { k: 'commit' } | { k: 'undo' } | { k: 'redo' } | { k: 'jump'; i: number } | { k: 'reset' }
const op: fc.Arbitrary<Op> = fc.oneof(
  { weight: 5, arbitrary: fc.record({ k: fc.constant('drag' as const), v: fc.integer({ min: -5, max: 5 }) }) },
  { weight: 4, arbitrary: fc.constant({ k: 'commit' as const }) },
  { weight: 3, arbitrary: fc.constant({ k: 'undo' as const }) },
  { weight: 2, arbitrary: fc.constant({ k: 'redo' as const }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('jump' as const), i: fc.nat(8) }) },
  { weight: 1, arbitrary: fc.constant({ k: 'reset' as const }) },
)

describe('기록', () => {
  it('되돌리기 · 다시 하기가 단순한 목록 모델과 늘 같다', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(op, { maxLength: 40 }), async (ops) => {
        closeAll()
        db.clear()
        await editor().openFiles([file('a.jpg')])
        let hist = [0]
        let at = 0
        let cur = 0
        const commit = (): void => {
          if (cur === hist[at]) return
          hist = [...hist.slice(0, at + 1), cur]
          at++
        }
        let dirty = false
        for (const o of ops) {
          if (o.k === 'drag') {
            editor().setValue('light.exposure', o.v)
            if (o.v !== cur) dirty = true
            cur = o.v
          } else if (o.k === 'commit') {
            editor().commit()
            commit()
            dirty = false
          } else if (o.k === 'undo') {
            editor().undo()
            commit()
            at = Math.max(0, at - 1)
            cur = hist[at]
            dirty = false
          } else if (o.k === 'redo') {
            editor().redo()
            if (!dirty && at < hist.length - 1) cur = hist[++at]
          } else if (o.k === 'jump') {
            editor().jumpTo(o.i)
            commit()
            if (o.i < hist.length) at = o.i
            cur = hist[at]
            dirty = false
          } else {
            editor().resetAll()
            cur = 0
            commit()
            dirty = false
          }
          const d = editor().current()
          expect(d?.history.map((h) => h.params.light.exposure)).toEqual(hist)
          expect([d?.historyIndex, exposure()]).toEqual([at, cur])
        }
      }),
      { numRuns: 150 },
    )
  })

  it('기록은 200칸을 넘지 않고 「원본」 칸은 남는다', async () => {
    await editor().openFiles([file('a.jpg')])
    for (let i = 1; i <= 450; i++) editor().setValue('light.exposure', i / 100, { commit: true })
    const d = editor().current()
    expect(d?.history.length).toBe(200)
    expect(d?.history[0].params.light.exposure).toBe(0)
    expect(d?.history[199].params.light.exposure).toBe(4.5)
  })
})

describe('저장', () => {
  it('편집하고 바로 닫아도 마지막 모습이 저장된다', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.tuple(fc.integer({ min: -5, max: 5 }), fc.boolean()), { minLength: 1, maxLength: 6 }), async (steps) => {
        closeAll()
        db.clear()
        await editor().openFiles([file('a.jpg'), file('b.jpg')])
        for (const [v, commit] of steps) editor().setValue('light.exposure', v, { commit })
        const last = editor().current()?.params
        editor().closeDoc(editor().docs[0].id)
        await editor().openFiles([file('a.jpg')])
        const again = editor().docs.find((d) => d.name === 'a.jpg')
        expect(last && again && paramsEqual(again.params, last)).toBe(true)
      }),
      { numRuns: 60 },
    )
  })

  it('화면이 사라질 때 끄는 중인 값까지 바로 저장된다', async () => {
    await editor().openFiles([file('a.jpg'), file('b.jpg')])
    editor().setValue('light.exposure', 2, { commit: true })
    editor().selectDoc(editor().docs[1].id)
    editor().setValue('light.exposure', 3)
    flushSaves()
    const saved = [...db.values()].map((v) => (v as { params: { light: { exposure: number } } }).params.light.exposure)
    expect(saved.sort()).toEqual([2, 3])
  })

  it('IndexedDB 쓰기가 끊긴 채 닫혀도 다시 열면 마지막 모습이고, 옮긴 뒤에는 남는 것이 없다', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.tuple(fc.integer({ min: -3, max: 3 }), fc.constantFrom('편집' as const, '끊기고 닫힘' as const, '잘 닫힘' as const)), { minLength: 1, maxLength: 8 }), async (steps) => {
        cut.on = false
        closeAll()
        db.clear()
        local.clear()
        await editor().openFiles([file('a.jpg')])
        for (const [v, how] of steps) {
          editor().setValue('light.exposure', v)
          if (how === '편집') continue
          cut.on = how === '끊기고 닫힘'
          flushSaves()
          await Promise.resolve()
          closeAll()
          cut.on = false
          // 저장 시각은 ms 단위라 다음 편집이 같은 시각이어도 된다
          await editor().openFiles([file('a.jpg')])
          expect(exposure()).toBe(v)
          expect(local.size).toBe(0)
        }
      }),
      { numRuns: 100 },
    )
  })

  it('같은 파일을 겹쳐 열어도 문서는 하나다', async () => {
    await Promise.all([editor().openFiles([file('a.jpg'), file('b.jpg')]), editor().openFiles([file('b.jpg'), file('a.jpg')])])
    expect(editor().docs.map((d) => d.name).sort()).toEqual(['a.jpg', 'b.jpg'])
    expect(editor().docs.some((d) => d.id === editor().currentId)).toBe(true)
  })
})
