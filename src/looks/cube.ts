// .cube(3D LUT) 읽기
import type { LocalText, Lut3D } from '../core/types'

/** 받는 가장 큰 격자(한 변) */
export const MAX_CUBE_SIZE = 129

export type CubeErrorCode = 'empty' | 'notCube' | 'oneD' | 'badSize' | 'tooBig' | 'badDomain' | 'badValue' | 'count'

/** 읽기 실패. text 는 화면에 그대로 보일 글(한 · 영), message 는 한국어 */
export class CubeError extends Error {
  readonly code: CubeErrorCode
  readonly text: LocalText
  constructor(code: CubeErrorCode, text: LocalText) {
    super(text.ko)
    this.name = 'CubeError'
    this.code = code
    this.text = text
  }
}

function fail(code: CubeErrorCode, ko: string, en: string): never {
  throw new CubeError(code, { ko, en })
}

// 공백 · 탭 · 줄바꿈 따위
const isSpace = (c: number): boolean => c === 32 || (c >= 9 && c <= 13)
// 숫자 줄의 첫 글자: 0-9 + - .
const isNumStart = (c: number): boolean => (c >= 48 && c <= 57) || c === 43 || c === 45 || c === 46

// 줄에서 숫자 want 개를 out 에. 모자라거나 숫자가 아니면 false
function readNumbers(text: string, from: number, to: number, out: Float64Array | number[], want: number): boolean {
  let i = from
  for (let n = 0; n < want; n++) {
    while (i < to && isSpace(text.charCodeAt(i))) i++
    if (i >= to) return false
    let j = i
    while (j < to && !isSpace(text.charCodeAt(j))) j++
    const v = Number(text.slice(i, j))
    if (!Number.isFinite(v)) return false
    out[n] = v
    i = j
  }
  return true
}

// 남은 숫자 줄 수(LUT_3D_SIZE 가 없을 때 크기 짐작용)
function countRows(text: string, from: number): number {
  let n = 0
  let pos = from
  const len = text.length
  while (pos < len) {
    let end = text.indexOf('\n', pos)
    if (end < 0) end = len
    let a = pos
    while (a < end && isSpace(text.charCodeAt(a))) a++
    if (a < end && isNumStart(text.charCodeAt(a))) n++
    pos = end + 1
  }
  return n
}

// 같은 내용이면 같은 id
function hashId(size: number, data: Float32Array): string {
  const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  let h = (0x811c9dc5 ^ size) >>> 0
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i]
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return `lut-${size}-${h.toString(16).padStart(8, '0')}`
}

// 입력 범위가 0..1 이 아닌 표를 0..1 격자로 다시 뽑는다(삼선형)
function toUnitDomain(src: Float32Array, n: number, lo: number[], hi: number[]): Float32Array {
  const out = new Float32Array(src.length)
  const last = n - 1
  const pos = (v: number, ch: number): number => {
    const t = ((v - lo[ch]) / (hi[ch] - lo[ch])) * last
    return t < 0 ? 0 : t > last ? last : t
  }
  let o = 0
  for (let b = 0; b < n; b++) {
    const fb = pos(b / last, 2)
    const b0 = Math.min(Math.floor(fb), last - 1)
    const tb = fb - b0
    for (let g = 0; g < n; g++) {
      const fg = pos(g / last, 1)
      const g0 = Math.min(Math.floor(fg), last - 1)
      const tg = fg - g0
      for (let r = 0; r < n; r++) {
        const fr = pos(r / last, 0)
        const r0 = Math.min(Math.floor(fr), last - 1)
        const tr = fr - r0
        const i000 = (r0 + n * (g0 + n * b0)) * 3
        const i100 = i000 + 3
        const i010 = i000 + n * 3
        const i110 = i010 + 3
        const i001 = i000 + n * n * 3
        const i101 = i001 + 3
        const i011 = i001 + n * 3
        const i111 = i011 + 3
        for (let c = 0; c < 3; c++) {
          const c00 = src[i000 + c] + (src[i100 + c] - src[i000 + c]) * tr
          const c10 = src[i010 + c] + (src[i110 + c] - src[i010 + c]) * tr
          const c01 = src[i001 + c] + (src[i101 + c] - src[i001 + c]) * tr
          const c11 = src[i011 + c] + (src[i111 + c] - src[i011 + c]) * tr
          const c0 = c00 + (c10 - c00) * tg
          const c1 = c01 + (c11 - c01) * tg
          out[o++] = c0 + (c1 - c0) * tb
        }
      }
    }
  }
  return out
}

/**
 * .cube 글을 3D LUT 으로. 주석(#) · TITLE · LUT_3D_SIZE · DOMAIN_MIN/MAX(· LUT_3D_INPUT_RANGE)를 읽는다.
 * 입력 범위가 0..1 이 아니면 0..1 격자로 다시 뽑고, 값은 0..1 로 자른다.
 * 1D LUT · 값 개수가 안 맞는 파일 · LUT 이 아닌 파일은 CubeError.
 */
export function parseCube(text: string, name: string): Lut3D {
  if (typeof text !== 'string' || text.trim().length === 0) fail('empty', '빈 파일이에요.', 'This file is empty.')
  if (text.indexOf('\u0000') >= 0) fail('notCube', 'LUT(.cube) 파일이 아니에요.', 'This is not a .cube LUT file.')
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  if (text.indexOf('\n') < 0 && text.indexOf('\r') >= 0) text = text.replace(/\r/g, '\n')

  let size = 0
  let total = 0
  let title = ''
  const lo = [0, 0, 0]
  const hi = [1, 1, 1]
  let data: Float32Array | null = null
  let rows = 0
  const rgb = [0, 0, 0]
  const pair = [0, 0]

  const len = text.length
  let pos = 0
  let lineNo = 0
  while (pos < len) {
    let end = text.indexOf('\n', pos)
    if (end < 0) end = len
    lineNo++
    let a = pos
    let b = end
    pos = end + 1
    while (a < b && isSpace(text.charCodeAt(a))) a++
    while (b > a && isSpace(text.charCodeAt(b - 1))) b--
    if (a === b) continue
    const c = text.charCodeAt(a)
    if (c === 35) continue // #

    if (isNumStart(c)) {
      if (!data) {
        if (!size) {
          // 크기 줄이 없으면 값 줄 수로 짐작
          const n = countRows(text, a)
          const guess = Math.round(Math.cbrt(n))
          if (guess < 2 || guess * guess * guess !== n) {
            fail('badSize', 'LUT_3D_SIZE 줄이 없어서 크기를 알 수 없어요.', 'The LUT_3D_SIZE line is missing, so the size is unknown.')
          }
          if (guess > MAX_CUBE_SIZE) fail('tooBig', `LUT 이 너무 커요(${guess}). ${MAX_CUBE_SIZE} 이하만 쓸 수 있어요.`, `This LUT is too large (${guess}). The limit is ${MAX_CUBE_SIZE}.`)
          size = guess
        }
        total = size * size * size
        data = new Float32Array(total * 3)
      }
      if (rows < total) {
        if (!readNumbers(text, a, b, rgb, 3)) {
          fail('badValue', `${lineNo}번째 줄을 읽을 수 없어요. 숫자 세 개가 있어야 해요.`, `Line ${lineNo} could not be read. It needs three numbers.`)
        }
        const o = rows * 3
        data[o] = rgb[0] < 0 ? 0 : rgb[0] > 1 ? 1 : rgb[0]
        data[o + 1] = rgb[1] < 0 ? 0 : rgb[1] > 1 ? 1 : rgb[1]
        data[o + 2] = rgb[2] < 0 ? 0 : rgb[2] > 1 ? 1 : rgb[2]
      }
      rows++
      continue
    }

    // 머리말
    let k = a
    while (k < b && !isSpace(text.charCodeAt(k))) k++
    const key = text.slice(a, k).toUpperCase()
    if (key === 'TITLE') {
      title = text.slice(k, b).trim().replace(/^"(.*)"$/, '$1').trim()
    } else if (key === 'LUT_1D_SIZE' || key === 'LUT_1D_INPUT_RANGE') {
      fail('oneD', '1D LUT 은 쓸 수 없어요. 3D LUT(.cube) 파일을 골라 주세요.', '1D LUTs are not supported. Choose a 3D LUT (.cube) file.')
    } else if (key === 'LUT_3D_SIZE') {
      const n = Number(text.slice(k, b).trim())
      if (!Number.isInteger(n) || n < 2) fail('badSize', 'LUT_3D_SIZE 값이 잘못됐어요.', 'The LUT_3D_SIZE value is invalid.')
      if (n > MAX_CUBE_SIZE) fail('tooBig', `LUT 이 너무 커요(${n}). ${MAX_CUBE_SIZE} 이하만 쓸 수 있어요.`, `This LUT is too large (${n}). The limit is ${MAX_CUBE_SIZE}.`)
      if (data) fail('badSize', 'LUT_3D_SIZE 줄이 값보다 뒤에 있어요.', 'The LUT_3D_SIZE line comes after the values.')
      size = n
    } else if (key === 'DOMAIN_MIN' || key === 'DOMAIN_MAX') {
      if (!readNumbers(text, k, b, key === 'DOMAIN_MIN' ? lo : hi, 3)) fail('badDomain', `${key} 값이 잘못됐어요.`, `The ${key} value is invalid.`)
    } else if (key === 'LUT_3D_INPUT_RANGE') {
      if (!readNumbers(text, k, b, pair, 2)) fail('badDomain', `${key} 값이 잘못됐어요.`, `The ${key} value is invalid.`)
      lo.fill(pair[0])
      hi.fill(pair[1])
    }
    // 모르는 머리말은 넘어간다
  }

  if (!data) {
    if (size) fail('count', 'LUT 값이 없어요. 파일이 잘렸을 수 있어요.', 'The LUT has no values. The file may be cut off.')
    return fail('notCube', 'LUT(.cube) 파일이 아니에요.', 'This is not a .cube LUT file.')
  }
  if (rows !== total) {
    fail(
      'count',
      `값이 ${total.toLocaleString('en-US')}줄 있어야 하는데 ${rows.toLocaleString('en-US')}줄이에요. 파일이 잘렸거나 크기가 잘못 적혔어요.`,
      `Expected ${total.toLocaleString('en-US')} rows of values but found ${rows.toLocaleString('en-US')}. The file may be cut off or the size is wrong.`,
    )
  }
  for (let ch = 0; ch < 3; ch++) {
    if (!(hi[ch] > lo[ch])) fail('badDomain', 'DOMAIN_MIN 이 DOMAIN_MAX 보다 작아야 해요.', 'DOMAIN_MIN must be less than DOMAIN_MAX.')
  }
  const unit = lo.every((v) => v === 0) && hi.every((v) => v === 1)
  const out = unit ? data : toUnitDomain(data, size, lo, hi)

  const label = (name ?? '').replace(/\.cube$/i, '').trim() || title || 'LUT'
  return { id: hashId(size, out), name: label, size, data: out }
}
