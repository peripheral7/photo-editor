// 파일 저장: 내려받기 · 폴더에 쓰기(File System Access API)
import { numbered } from './name'

type DirHandle = FileSystemDirectoryHandle

interface PickerWindow {
  showDirectoryPicker?: (opts?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<DirHandle>
}

const REVOKE_DELAY = 30_000
/** 연달아 내려받을 때 사이 틈(브라우저가 묶음을 놓치지 않게) */
export const DOWNLOAD_GAP = 250

export const canPickDirectory = (): boolean => typeof window !== 'undefined' && typeof (window as PickerWindow).showDirectoryPicker === 'function'

/** 폴더 고르기. 사용자가 닫으면 null */
export async function pickDirectory(): Promise<DirHandle | null> {
  const pick = (window as PickerWindow).showDirectoryPicker
  if (!pick) return null
  try {
    return await pick.call(window, { id: 'hyeonsangsil-export', mode: 'readwrite' })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return null
    throw err
  }
}

async function exists(dir: DirHandle, name: string): Promise<boolean> {
  try {
    await dir.getFileHandle(name)
    return true
  } catch (err) {
    if (err instanceof DOMException && (err.name === 'NotFoundError' || err.name === 'TypeMismatchError')) return err.name === 'TypeMismatchError'
    throw err
  }
}

/**
 * 폴더에 쓴다. 폴더에 이미 있거나 taken(이번에 쓴 이름, 소문자)에 든 이름은 번호를 붙여 피한다.
 * 쓴 이름을 돌려주고 taken 에 더한다
 */
export async function writeToDirectory(dir: DirHandle, name: string, blob: Blob, taken: Set<string> = new Set()): Promise<string> {
  let n = 1
  let final = name
  while (taken.has(final.toLowerCase()) || (await exists(dir, final))) final = numbered(name, ++n)
  taken.add(final.toLowerCase())
  const handle = await dir.getFileHandle(final, { create: true })
  const w = await handle.createWritable()
  try {
    await w.write(blob)
    await w.close()
  } catch (err) {
    await w.abort().catch(() => undefined)
    throw err
  }
  return final
}

export function downloadBlob(blob: Blob, name: string): void {
  const a = document.createElement('a')
  const url = URL.createObjectURL(blob)
  a.href = url
  a.download = name
  a.style.display = 'none'
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY)
}

export function downloadText(text: string, name: string, type = 'application/json'): void {
  downloadBlob(new Blob([text], { type }), name)
}

/** 파일 하나 고르기(글로 읽을 파일). 닫으면 아무 일도 없다 */
export function pickTextFile(accept: string, onPick: (file: File) => void): void {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = accept
  input.style.display = 'none'
  const done = (): void => input.remove()
  input.addEventListener('change', () => {
    const file = input.files?.[0]
    done()
    if (file) onPick(file)
  })
  input.addEventListener('cancel', done)
  document.body.append(input)
  input.click()
}
