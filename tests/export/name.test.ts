import { describe, expect, it } from 'vitest'
import { baseName, exportName, numbered, uniqueName } from '../../src/export/name'

describe('파일 이름', () => {
  it('원본 이름 + 붙임말 + 확장자', () => {
    expect(exportName('DSC_0012.NEF', '-edit', 'jpg')).toBe('DSC_0012-edit.jpg')
    expect(exportName('눈 오는 저녁.jpeg', '', 'webp')).toBe('눈 오는 저녁.webp')
    expect(exportName('a.b.c.heic', '_web', 'png')).toBe('a.b.c_web.png')
  })

  it('확장자가 없거나 점으로 시작해도', () => {
    expect(baseName('photo')).toBe('photo')
    expect(baseName('.hidden')).toBe('.hidden')
    expect(baseName('')).toBe('photo')
    expect(baseName('...')).toBe('photo')
  })

  it('못 쓰는 글자는 바꾸고 붙임말에서는 뺀다', () => {
    expect(baseName('a:b?c*.jpg')).toBe('a_b_c_')
    expect(baseName('C:\\Users\\me\\shot.jpg')).toBe('shot')
    expect(baseName('dir/sub/shot 1.png')).toBe('shot 1')
    expect(exportName('x.jpg', '-a/b:c', 'jpg')).toBe('x-abc.jpg')
  })

  it('겹치면 번호', () => {
    const taken = new Set<string>()
    expect(uniqueName('a-edit.jpg', taken)).toBe('a-edit.jpg')
    expect(uniqueName('a-edit.jpg', taken)).toBe('a-edit-2.jpg')
    expect(uniqueName('A-EDIT.JPG', taken)).toBe('A-EDIT-3.JPG')
    expect(uniqueName('b.jpg', taken)).toBe('b.jpg')
    expect(numbered('noext', 4)).toBe('noext-4')
  })

  it('번호를 붙인 이름이 이미 있어도 건너뛴다', () => {
    const taken = new Set(['a.jpg', 'a-2.jpg'])
    expect(uniqueName('a.jpg', taken)).toBe('a-3.jpg')
  })
})
