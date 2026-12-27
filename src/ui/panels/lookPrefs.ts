// 필터 즐겨찾기 · 최근 쓴 것 · 보던 묶음 — 기기에 저장(localStorage)
import { useSyncExternalStore } from 'react'

const KEY = 'hyeonsangsil.looks'
const MAX_RECENT = 8

export interface LookPrefs {
  fav: string[]
  recent: string[]
  tab: string | null
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

function load(): LookPrefs {
  try {
    const raw = localStorage.getItem(KEY)
    const v: unknown = raw ? JSON.parse(raw) : null
    if (v === null || typeof v !== 'object') return { fav: [], recent: [], tab: null }
    const o = v as Record<string, unknown>
    return { fav: strings(o.fav), recent: strings(o.recent).slice(0, MAX_RECENT), tab: typeof o.tab === 'string' ? o.tab : null }
  } catch {
    return { fav: [], recent: [], tab: null }
  }
}

let prefs = load()
const listeners = new Set<() => void>()

function save(next: LookPrefs): void {
  prefs = next
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // 저장 못 해도 이번 화면에서는 그대로 쓴다
  }
  for (const fn of listeners) fn()
}

const subscribe = (fn: () => void): (() => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

const get = (): LookPrefs => prefs

export const useLookPrefs = (): LookPrefs => useSyncExternalStore(subscribe, get, get)

export function toggleFav(id: string): void {
  save({ ...prefs, fav: prefs.fav.includes(id) ? prefs.fav.filter((x) => x !== id) : [...prefs.fav, id] })
}

export function pushRecent(id: string): void {
  if (prefs.recent[0] === id) return
  save({ ...prefs, recent: [id, ...prefs.recent.filter((x) => x !== id)].slice(0, MAX_RECENT) })
}

export function rememberTab(tab: string): void {
  if (prefs.tab !== tab) save({ ...prefs, tab })
}
