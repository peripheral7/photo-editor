// 기기 안 저장: 편집값 · LUT · 프리셋 = IndexedDB, 작은 설정 = localStorage
const DB_NAME = 'hyeonsangsil'
const DB_VERSION = 1
export type StoreName = 'edits' | 'luts' | 'presets'
const STORES: StoreName[] = ['edits', 'luts', 'presets']

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('indexedDB 없음'))
      return
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      for (const name of STORES) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('indexedDB 열기 실패'))
    req.onblocked = () => reject(new Error('indexedDB 막힘'))
  })
  // 실패하면 다음에 다시 시도
  dbPromise.catch(() => {
    dbPromise = null
  })
  return dbPromise
}

function run<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, mode)
        const req = fn(tx.objectStore(store))
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error ?? new Error('indexedDB 요청 실패'))
        tx.onabort = () => reject(tx.error ?? new Error('indexedDB 중단'))
      }),
  )
}

// 저장은 편의 기능 — 못 써도(사생활 보호 창 등) 편집은 이어진다
const quiet = <T>(p: Promise<T>, fallback: T, what: string): Promise<T> =>
  p.catch((err: unknown) => {
    console.warn(`[저장] ${what}`, err)
    return fallback
  })

export const idbGet = <T>(store: StoreName, key: string): Promise<T | undefined> =>
  quiet(run<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>), undefined, '읽기 실패')

export const idbPut = (store: StoreName, key: string, value: unknown): Promise<boolean> =>
  quiet(
    run(store, 'readwrite', (s) => s.put(value, key)).then(() => true),
    false,
    '쓰기 실패',
  )

export const idbDelete = (store: StoreName, key: string): Promise<boolean> =>
  quiet(
    run(store, 'readwrite', (s) => s.delete(key)).then(() => true),
    false,
    '지우기 실패',
  )

export const idbAll = <T>(store: StoreName): Promise<T[]> => quiet(run<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>), [], '목록 실패')

// ───────── 작은 설정 ─────────

const PREFS_KEY = 'hyeonsangsil.prefs'

export interface Prefs {
  lang?: 'ko' | 'en'
  collapsed?: Record<string, boolean>
  histogram?: boolean
}

export function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    const v: unknown = raw ? JSON.parse(raw) : null
    return v && typeof v === 'object' ? (v as Prefs) : {}
  } catch {
    return {}
  }
}

export function savePrefs(patch: Prefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...loadPrefs(), ...patch }))
  } catch {
    // 저장 못 해도 동작은 같다
  }
}
