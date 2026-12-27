// 파일 받기: 고르기 · 끌어다 놓기 · 붙여넣기
import { useEffect, useState } from 'react'
import { editor, modules } from '../state'
import { t } from './i18n'

const isCube = (f: File): boolean => /\.cube$/i.test(f.name)

// .cube 를 더하고, 사진이 열려 있으면 바로 건다
async function takeLut(file: File): Promise<void> {
  const lut = await editor().addLutFile(file)
  if (!lut) return
  const s = editor()
  if (s.currentId) s.setValue('lut.id', lut.id, { commit: true, label: lut.name })
  s.toast(t(`${lut.name} LUT 를 더했어요.`, `Added the ${lut.name} LUT.`), 'ok')
}

/** 받은 파일 나누기: .cube 는 LUT, 나머지는 사진 */
export function takeFiles(files: Iterable<File>): void {
  const all = [...files]
  const cubes = all.filter(isCube)
  const photos = all.filter((f) => !isCube(f))
  for (const f of cubes) void takeLut(f)
  if (photos.length > 0) void editor().openFiles(photos)
}

/** 파일 고르는 창 열기 */
export function pickFiles(opts: { accept?: string; multiple?: boolean; onPick?: (files: File[]) => void } = {}): void {
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = opts.multiple ?? true
  input.accept = opts.accept ?? modules.decoder.accept
  input.style.display = 'none'
  const done = (): void => input.remove()
  input.addEventListener('change', () => {
    const files = Array.from(input.files ?? [])
    done()
    if (files.length === 0) return
    if (opts.onPick) opts.onPick(files)
    else takeFiles(files)
  })
  input.addEventListener('cancel', done)
  document.body.append(input)
  input.click()
}

const hasFiles = (e: DragEvent): boolean => Array.from(e.dataTransfer?.types ?? []).includes('Files')

/** 창 어디에나 끌어다 놓기. 끄는 중이면 true */
export function useFileDrop(): boolean {
  const [over, setOver] = useState(false)
  useEffect(() => {
    let depth = 0
    const enter = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth++
      setOver(true)
    }
    const move = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    }
    const leave = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setOver(false)
    }
    const drop = (e: DragEvent): void => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setOver(false)
      const files = Array.from(e.dataTransfer?.files ?? [])
      if (files.length > 0) takeFiles(files)
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragover', move)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragover', move)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [])
  return over
}
