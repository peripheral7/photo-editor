import { describe, expect, it } from 'vitest'

// 타입 묶음(@types/node) 없이 돌도록 이름을 이어 붙여 부른다
const fs: { readFileSync(path: URL, enc: 'utf8'): string; existsSync(path: URL): boolean } = await import(/* @vite-ignore */ 'node:' + 'fs')
const at = (rel: string): URL => new URL(`../../${rel}`, import.meta.url)
const read = (rel: string): string => fs.readFileSync(at(rel), 'utf8')
const TEXT = read('public/licenses.txt')
const DEPS = Object.keys((JSON.parse(read('package.json')) as { dependencies: Record<string, string> }).dependencies)

/** 패키지 안 라이선스 글(없으면 null) — tests/export/licenses.cjs 와 같은 자리 */
const FILES: Record<string, string | null> = {
  react: 'LICENSE',
  'react-dom': 'LICENSE',
  scheduler: 'LICENSE',
  zustand: 'LICENSE',
  exifr: 'LICENSE',
  pretendard: 'dist/LICENSE.txt',
  'libheif-js': 'libheif-wasm/LICENSE',
  'libraw-wasm': null,
  'onnxruntime-web': null,
  'onnxruntime-common': null,
}

describe('오픈소스 고지(public/licenses.txt)', () => {
  it('의존 패키지가 빠짐없이 들어 있다', () => {
    for (const name of DEPS) expect(Object.keys(FILES), name).toContain(name)
  })

  for (const [name, file] of Object.entries(FILES)) {
    it(`${name}: 설치된 버전 · 표기 · 글이 그대로`, () => {
      const pkg = JSON.parse(read(`node_modules/${name}/package.json`)) as { version: string; license: string }
      expect(TEXT).toContain(`\n${name} ${pkg.version}\n라이선스 표기(package.json): ${pkg.license}\n`)
      if (file) expect(TEXT).toContain(read(`node_modules/${name}/${file}`).replace(/\r\n/g, '\n').trimEnd())
      else expect(TEXT).toContain('글: 패키지에 라이선스 글이 없음')
    })
  }

  it('libraw-wasm 에는 여전히 라이선스 글이 없다(생기면 고지를 다시 만든다)', () => {
    for (const f of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'COPYING', 'license']) expect(fs.existsSync(at(`node_modules/libraw-wasm/${f}`)), f).toBe(false)
  })
})
