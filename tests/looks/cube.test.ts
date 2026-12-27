// .cube 읽기
import { describe, expect, it } from 'vitest'
import { CubeError, MAX_CUBE_SIZE, parseCube } from '../../src/looks'

// 항등 LUT 글. f 로 출력값을 바꾼다. r 이 가장 빨리 돈다
function cubeText(n: number, opts: { head?: string[]; f?: (r: number, g: number, b: number) => [number, number, number]; eol?: string; lo?: number; hi?: number } = {}): string {
  const { head = [`LUT_3D_SIZE ${n}`], f = (r, g, b) => [r, g, b], eol = '\n', lo = 0, hi = 1 } = opts
  const lines = [...head]
  for (let b = 0; b < n; b++)
    for (let g = 0; g < n; g++)
      for (let r = 0; r < n; r++) {
        const at = (i: number): number => lo + ((hi - lo) * i) / (n - 1)
        lines.push(
          f(at(r), at(g), at(b))
            .map((v) => v.toFixed(6))
            .join(' '),
        )
      }
  return lines.join(eol) + eol
}

const codeOf = (fn: () => unknown): string => {
  try {
    fn()
  } catch (e) {
    expect(e).toBeInstanceOf(CubeError)
    const err = e as CubeError
    expect(err.message.length).toBeGreaterThan(0)
    expect(err.text.ko).toBe(err.message)
    expect(err.text.en.length).toBeGreaterThan(0)
    return err.code
  }
  return 'ok'
}

describe('parseCube', () => {
  it('주석 · TITLE · 크기 · 범위를 읽는다', () => {
    const text = [
      '# 만든 곳 주석',
      'TITLE "Warm Test"',
      '',
      'LUT_3D_SIZE 2',
      'DOMAIN_MIN 0.0 0.0 0.0',
      'DOMAIN_MAX 1.0 1.0 1.0',
      '# 값',
      '0 0 0',
      '1 0 0',
      '0 1 0',
      '1 1 0',
      '0 0 1',
      '1 0 1',
      '0 1 1',
      '  1.0\t1.0   1.0  ',
    ].join('\n')
    const lut = parseCube(text, 'warm.cube')
    expect(lut.size).toBe(2)
    expect(lut.name).toBe('warm')
    expect(lut.data).toBeInstanceOf(Float32Array)
    expect(lut.data.length).toBe(24)
    // r 이 가장 빨리 돈다: 둘째 칸 = (1,0,0)
    expect(Array.from(lut.data.slice(3, 6))).toEqual([1, 0, 0])
    expect(Array.from(lut.data.slice(6, 9))).toEqual([0, 1, 0])
    expect(Array.from(lut.data.slice(12, 15))).toEqual([0, 0, 1])
    expect(lut.id).toMatch(/^lut-2-[0-9a-f]{8}$/)
  })

  it('이름: 파일 이름 → TITLE → LUT', () => {
    const text = cubeText(2, { head: ['TITLE "Soft Fade"', 'LUT_3D_SIZE 2'] })
    expect(parseCube(text, 'My Look.CUBE').name).toBe('My Look')
    expect(parseCube(text, 'already-stripped').name).toBe('already-stripped')
    expect(parseCube(text, '').name).toBe('Soft Fade')
    expect(parseCube(cubeText(2), '  ').name).toBe('LUT')
  })

  it('CRLF · CR · BOM · 소문자 머리말 · 모르는 머리말', () => {
    const want = Array.from(parseCube(cubeText(3), 'a').data)
    expect(Array.from(parseCube(cubeText(3, { eol: '\r\n' }), 'a').data)).toEqual(want)
    expect(Array.from(parseCube(cubeText(3, { eol: '\r' }), 'a').data)).toEqual(want)
    expect(Array.from(parseCube('\ufeff' + cubeText(3), 'a').data)).toEqual(want)
    expect(parseCube(cubeText(3, { head: ['lut_3d_size 3'] }), 'a').size).toBe(3)
    expect(parseCube(cubeText(3, { head: ['LUT_IN_VIDEO_RANGE', 'LUT_3D_SIZE 3', 'LUT_OUT_VIDEO_RANGE'] }), 'a').size).toBe(3)
  })

  it('항등 17 · 33 은 값이 그대로', () => {
    for (const n of [17, 33]) {
      const lut = parseCube(cubeText(n), 'id')
      expect(lut.size).toBe(n)
      expect(lut.data.length).toBe(n * n * n * 3)
      let worst = 0
      let i = 0
      for (let b = 0; b < n; b++)
        for (let g = 0; g < n; g++)
          for (let r = 0; r < n; r++) {
            worst = Math.max(worst, Math.abs(lut.data[i++] - r / (n - 1)), Math.abs(lut.data[i++] - g / (n - 1)), Math.abs(lut.data[i++] - b / (n - 1)))
          }
      expect(worst).toBeLessThan(1e-6)
    }
  })

  it('값은 0..1 로 자른다 · 지수 표기', () => {
    const text = ['LUT_3D_SIZE 2', '-0.2 0 0', '1.5 0 0', '0 1e-1 0', '1 1 0', '0 0 1', '1 0 1', '0 1 1', '1 1 1'].join('\n')
    const lut = parseCube(text, 'a')
    expect(lut.data[0]).toBe(0)
    expect(lut.data[3]).toBe(1)
    expect(lut.data[7]).toBeCloseTo(0.1, 6)
  })

  it('입력 범위가 0..1 이 아니면 0..1 격자로 다시 뽑는다', () => {
    // 입력 0..2 를 반으로 줄이는 표(out = in / 2). 0..1 구간만 쓰면 out = in / 2
    const n = 5
    const text = cubeText(n, { head: [`LUT_3D_SIZE ${n}`, 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 2 2 2'], lo: 0, hi: 2, f: (r, g, b) => [r / 2, g / 2, b / 2] })
    const lut = parseCube(text, 'wide')
    expect(lut.size).toBe(n)
    let i = 0
    for (let b = 0; b < n; b++)
      for (let g = 0; g < n; g++)
        for (let r = 0; r < n; r++) {
          expect(lut.data[i++]).toBeCloseTo(r / (n - 1) / 2, 5)
          expect(lut.data[i++]).toBeCloseTo(g / (n - 1) / 2, 5)
          expect(lut.data[i++]).toBeCloseTo(b / (n - 1) / 2, 5)
        }
    // LUT_3D_INPUT_RANGE 도 같은 뜻
    const alt = parseCube(cubeText(n, { head: [`LUT_3D_SIZE ${n}`, 'LUT_3D_INPUT_RANGE 0 2'], lo: 0, hi: 2, f: (r, g, b) => [r / 2, g / 2, b / 2] }), 'wide')
    expect(Array.from(alt.data)).toEqual(Array.from(lut.data))
    // 범위가 좁으면(0.25..0.75) 밖은 끝값
    const narrow = parseCube(cubeText(3, { head: ['LUT_3D_SIZE 3', 'DOMAIN_MIN 0.25 0.25 0.25', 'DOMAIN_MAX 0.75 0.75 0.75'], lo: 0.25, hi: 0.75 }), 'narrow')
    expect(narrow.data[0]).toBeCloseTo(0.25, 6)
    expect(narrow.data[narrow.data.length - 1]).toBeCloseTo(0.75, 6)
    expect(narrow.data[13 * 3]).toBeCloseTo(0.5, 6)
  })

  it('같은 내용이면 같은 id, 다르면 다른 id', () => {
    const a = parseCube(cubeText(5), 'a.cube')
    const b = parseCube(cubeText(5, { head: ['# 다른 주석', 'TITLE "x"', 'LUT_3D_SIZE 5'] }), 'b.cube')
    const c = parseCube(cubeText(5, { f: (r, g, bb) => [r * 0.9, g, bb] }), 'c.cube')
    expect(b.id).toBe(a.id)
    expect(c.id).not.toBe(a.id)
  })

  it('LUT_3D_SIZE 가 없어도 줄 수가 세제곱이면 읽는다', () => {
    expect(parseCube(cubeText(4, { head: ['TITLE "no size"'] }), 'a').size).toBe(4)
  })

  it('1D LUT 은 알기 쉬운 오류', () => {
    const text = ['TITLE "1D"', 'LUT_1D_SIZE 4', '0 0 0', '0.3 0.3 0.3', '0.6 0.6 0.6', '1 1 1'].join('\n')
    expect(codeOf(() => parseCube(text, 'a'))).toBe('oneD')
    expect(() => parseCube(text, 'a')).toThrow(/1D LUT/)
    expect(codeOf(() => parseCube('LUT_1D_INPUT_RANGE 0 1\nLUT_3D_SIZE 2\n', 'a'))).toBe('oneD')
  })

  it('잘못된 파일', () => {
    expect(codeOf(() => parseCube('', 'a'))).toBe('empty')
    expect(codeOf(() => parseCube('  \n\n ', 'a'))).toBe('empty')
    expect(codeOf(() => parseCube('{"hello": "world"}\n<xml/>', 'a'))).toBe('notCube')
    expect(codeOf(() => parseCube('# 주석만\n# 있는 파일\n', 'a'))).toBe('notCube')
    expect(codeOf(() => parseCube('\u0000\u0001\u0002PNG\u0000 0 0 0', 'a'))).toBe('notCube')
    expect(codeOf(() => parseCube(undefined as unknown as string, 'a'))).toBe('empty')
    // 크기
    expect(codeOf(() => parseCube('LUT_3D_SIZE 1\n0 0 0\n', 'a'))).toBe('badSize')
    expect(codeOf(() => parseCube('LUT_3D_SIZE abc\n0 0 0\n', 'a'))).toBe('badSize')
    expect(codeOf(() => parseCube('LUT_3D_SIZE 2.5\n0 0 0\n', 'a'))).toBe('badSize')
    expect(codeOf(() => parseCube(`LUT_3D_SIZE ${MAX_CUBE_SIZE + 1}\n0 0 0\n`, 'a'))).toBe('tooBig')
    expect(codeOf(() => parseCube('0 0 0\n1 1 1\n0.5 0.5 0.5\n', 'a'))).toBe('badSize')
    expect(codeOf(() => parseCube('0 0 0\nLUT_3D_SIZE 2\n', 'a'))).toBe('badSize')
    // 값
    expect(codeOf(() => parseCube('LUT_3D_SIZE 2\n', 'a'))).toBe('count')
    expect(codeOf(() => parseCube(cubeText(3).split('\n').slice(0, -3).join('\n'), 'a'))).toBe('count')
    expect(codeOf(() => parseCube(cubeText(3) + '0.5 0.5 0.5\n', 'a'))).toBe('count')
    expect(codeOf(() => parseCube(cubeText(2).replace('1.000000 0.000000 0.000000', '1.0 0.0'), 'a'))).toBe('badValue')
    expect(codeOf(() => parseCube(cubeText(2).replace('1.000000 0.000000 0.000000', '1.0 x 0.0'), 'a'))).toBe('badValue')
    // 범위
    expect(codeOf(() => parseCube(cubeText(2, { head: ['LUT_3D_SIZE 2', 'DOMAIN_MIN 1 1 1', 'DOMAIN_MAX 0 0 0'] }), 'a'))).toBe('badDomain')
    expect(codeOf(() => parseCube(cubeText(2, { head: ['LUT_3D_SIZE 2', 'DOMAIN_MAX 1 1'] }), 'a'))).toBe('badDomain')
  })

  it('오류 글은 몇 줄이 모자란지 · 어느 줄인지 알려 준다', () => {
    expect(() => parseCube(cubeText(3).split('\n').slice(0, -3).join('\n'), 'a')).toThrow(/27줄.*25줄/)
    expect(() => parseCube(cubeText(2).replace('1.000000 0.000000 0.000000', 'oops 0 0').replace('oops', '1.0 q'), 'a')).toThrow(/3번째 줄/)
  })

  it('65 격자도 빠르다', () => {
    const text = cubeText(65)
    const t0 = performance.now()
    const lut = parseCube(text, 'big')
    const ms = performance.now() - t0
    console.log(`parseCube 65³ (${(text.length / 1e6).toFixed(1)}MB) ${ms.toFixed(0)}ms`)
    expect(lut.size).toBe(65)
    expect(lut.data.length).toBe(65 * 65 * 65 * 3)
    expect(ms).toBeLessThan(1500)
  })
})
