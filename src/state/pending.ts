// 화면이 사라질 때 남은 편집 저장. IndexedDB 쓰기는 페이지가 닫히면 끊기므로(새로고침 · 탭 닫기)
// 바로 끝나는 localStorage 에 먼저 적고, 다음에 사진을 열 때 IndexedDB 로 옮긴다
import { idbDelete, idbGet, idbPut } from './persist'

const KEY = 'hyeonsangsil.pending'

/** 문서 열쇠 → 저장할 값. value 가 null 이면 저장본을 지운다 */
type Pending = Record<string, { savedAt: number; value: unknown }>

function read(): Pending {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Pending) : {}
  } catch {
    return {}
  }
}

function write(p: Pending): void {
  try {
    if (Object.keys(p).length === 0) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, JSON.stringify(p))
  } catch {
    // 못 적어도 IndexedDB 쓰기는 따로 간다
  }
}

/** IndexedDB 까지 들어갔으면 지운다(그 사이 더 새것을 적었으면 둔다) */
function clear(key: string, savedAt: number): void {
  const p = read()
  if (!(key in p) || (p[key]?.savedAt ?? 0) > savedAt) return
  delete p[key]
  write(p)
}

export const putEdit = (key: string, value: unknown): Promise<boolean> => (value === null ? idbDelete('edits', key) : idbPut('edits', key, value))

/** 바로 적고, IndexedDB 에도 쓴다 */
export function putEditNow(key: string, value: unknown, savedAt: number): void {
  write({ ...read(), [key]: { savedAt, value } })
  void putEdit(key, value).then((ok) => {
    if (ok) clear(key, savedAt)
  })
}

/** 지난번에 못 옮긴 것을 IndexedDB 로. 저장본이 더 새것이면 버린다 */
export async function recoverEdits(): Promise<void> {
  for (const [key, p] of Object.entries(read())) {
    if (p === null || typeof p !== 'object' || typeof p.savedAt !== 'number') {
      clear(key, Infinity)
      continue
    }
    const now = await idbGet<{ savedAt?: number }>('edits', key)
    if ((now?.savedAt ?? 0) > p.savedAt || (await putEdit(key, p.value ?? null))) clear(key, p.savedAt)
  }
}
