// 설치(PWA): 설치 물음 잡아 두기 · 설치 단추 상태 · 서비스 워커 등록
import { useSyncExternalStore } from 'react'

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

const SW_URL = './sw.js'

let pending: InstallPromptEvent | null = null
let watching = false
const listeners = new Set<() => void>()

const emit = (): void => {
  for (const fn of listeners) fn()
}

const subscribe = (fn: () => void): (() => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export const canInstall = (): boolean => pending !== null

/** 설치 물음을 띄울 수 있을 때만 true — 설치했거나 지원하지 않으면 false */
export function useCanInstall(): boolean {
  return useSyncExternalStore(subscribe, canInstall, canInstall)
}

export function watchInstall(): void {
  if (watching || typeof window === 'undefined') return
  watching = true
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    pending = e as InstallPromptEvent
    emit()
  })
  window.addEventListener('appinstalled', () => {
    pending = null
    emit()
  })
}

/** 물음은 한 번만 쓸 수 있다 — 닫아도 비운다 */
export async function promptInstall(): Promise<boolean> {
  const event = pending
  if (!event) return false
  pending = null
  emit()
  await event.prompt()
  const { outcome } = await event.userChoice
  return outcome === 'accepted'
}

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  const start = (): void => {
    navigator.serviceWorker.register(SW_URL).catch((err: unknown) => console.warn('service worker', err))
  }
  if (document.readyState === 'complete') start()
  else window.addEventListener('load', start, { once: true })
}
