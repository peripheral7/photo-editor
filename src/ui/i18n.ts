// 화면 글 한 · 영. 글자는 전부 t('한국어', 'English'), LocalText 는 tx()
// 언어가 바뀌면 App 이 통째로 다시 그린다 — memo 로 감싼 부품 안에서는 useLang() 을 부른다
import { useSyncExternalStore } from 'react'
import type { LocalText } from '../core/types'
import { loadPrefs, savePrefs } from '../state/persist'

export type Lang = 'ko' | 'en'

let lang: Lang = loadPrefs().lang === 'en' ? 'en' : 'ko'
const listeners = new Set<() => void>()

const applyDocLang = (): void => {
  if (typeof document !== 'undefined') document.documentElement.lang = lang
}
applyDocLang()

export const getLang = (): Lang => lang

export function setLang(next: Lang): void {
  if (next === lang) return
  lang = next
  savePrefs({ lang })
  applyDocLang()
  for (const fn of listeners) fn()
}

export const t = (ko: string, en: string): string => (lang === 'ko' ? ko : en)

export const tx = (text: LocalText): string => text[lang]

const subscribe = (fn: () => void): (() => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function useLang(): Lang {
  return useSyncExternalStore(subscribe, getLang, getLang)
}

/** 숫자를 화면 글로(소수 자리 고정, 음수 0 없음) */
export function fmtNum(v: number, digits = 0): string {
  const s = v.toFixed(digits)
  return Number(s) === 0 ? (0).toFixed(digits) : s
}
