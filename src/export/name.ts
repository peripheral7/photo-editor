// 내보낼 파일 이름(순수 함수): 원본 이름 + 붙임말 + 확장자, 겹치면 번호
import { cleanSuffix } from './settings'

const BASE_MAX = 120

/** 확장자를 뗀 이름. 파일 이름에 못 쓰는 글자는 밑줄로 */
export function baseName(file: string): string {
  const leaf = file.split(/[\\/]/).pop() ?? ''
  const dot = leaf.lastIndexOf('.')
  const stem = dot > 0 ? leaf.slice(0, dot) : leaf
  const clean = stem
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/, '')
    .trim()
    .slice(0, BASE_MAX)
  return clean || 'photo'
}

/** 원본 이름 + 붙임말 + 확장자. 예: ('DSC_0012.NEF', '-edit', 'jpg') → 'DSC_0012-edit.jpg' */
export function exportName(original: string, suffix: string, ext: string): string {
  return `${baseName(original)}${cleanSuffix(suffix)}.${ext}`
}

/** n 번째 이름: 'a-edit.jpg' → 'a-edit-2.jpg' */
export function numbered(name: string, n: number): string {
  if (n <= 1) return name
  const dot = name.lastIndexOf('.')
  return dot > 0 ? `${name.slice(0, dot)}-${n}${name.slice(dot)}` : `${name}-${n}`
}

/**
 * 이미 쓴 이름(대소문자 무시)과 겹치지 않는 이름. 쓴 이름은 taken 에 더한다
 */
export function uniqueName(name: string, taken: Set<string>): string {
  let n = 1
  let next = name
  while (taken.has(next.toLowerCase())) next = numbered(name, ++n)
  taken.add(next.toLowerCase())
  return next
}
