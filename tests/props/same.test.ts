// 빠르게 고친 계산이 곧이곧대로 한 계산과 비트까지 같은지. 아래 참고 계산은 고치기 전의 식이다
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { HOT_FLOOR, HOT_RATIO, suppressHotPixels } from '../../src/decode/develop'
import { shrinkArea } from '../../src/decode/resize'
import { areaResample } from '../../src/engine/prepare'
import { areaResize, bilinear, gauss, rng } from '../../src/redact/ops'

const noise = (n: number, seed: number, scale = 255): Float32Array => {
  const r = rng(seed)
  return Float32Array.from({ length: n }, () => r() * scale)
}
const size = fc.integer({ min: 1, max: 40 })
const ch = fc.constantFrom(1, 3, 4)
const seed = fc.nat(1e6)

function refGauss(src: Float32Array, w: number, h: number, c: number, sigma: number): Float32Array {
  const out = src.slice()
  if (!(sigma > 0.3) || w < 2 || h < 2) return out
  let lo = Math.floor(Math.sqrt((12 * sigma * sigma) / 3 + 1))
  if (lo % 2 === 0) lo--
  const m = Math.round((12 * sigma * sigma - 3 * lo * lo - 12 * lo - 9) / (-4 * lo - 4))
  const pass = (o: number, n: number, stride: number, r: number): void => {
    const line = Float32Array.from({ length: n }, (_, i) => out[o + i * stride])
    const inv = 1 / (2 * r + 1)
    let acc = line[0] * (r + 1)
    for (let i = 1; i <= r; i++) acc += line[Math.min(n - 1, i)]
    for (let i = 0; i < n; i++) {
      out[o + i * stride] = acc * inv
      acc += line[Math.min(n - 1, i + r + 1)] - line[Math.max(0, i - r)]
    }
  }
  for (const r of [0, 1, 2].map((i) => Math.max(0, ((i < m ? lo : lo + 2) - 1) / 2))) {
    if (r < 1) continue
    for (let k = 0; k < c; k++) {
      for (let y = 0; y < h; y++) pass(y * w * c + k, w, c, Math.min(r, w - 1))
      for (let x = 0; x < w; x++) pass(x * c + k, h, w * c, Math.min(r, h - 1))
    }
  }
  return out
}

function refArea(src: Float32Array, sw: number, sh: number, c: number, w: number, h: number): Float32Array {
  if (sw === w && sh === h) return src.slice()
  const axis = (from: Float32Array, n: number, m: number, lines: number, at: (i: number, l: number) => number, to: (i: number, l: number) => number): Float32Array => {
    const out = new Float32Array(m * lines)
    const f = n / m
    for (let x = 0; x < m; x++) {
      const a = x * f
      const b = Math.min(n, (x + 1) * f)
      const inv = 1 / (b - a)
      for (let i = Math.floor(a); i <= Math.min(n - 1, Math.ceil(b) - 1); i++) {
        const wt = (Math.min(b, i + 1) - Math.max(a, i)) * inv
        if (wt > 0) for (let l = 0; l < lines; l++) out[to(x, l)] += from[at(i, l)] * wt
      }
    }
    return out
  }
  const at = (n: number) => (i: number, l: number) => Math.floor(l / c) * n * c + i * c + (l % c)
  const mid = axis(src, sw, w, sh * c, at(sw), at(w))
  return axis(mid, sh, h, w * c, (j, l) => j * w * c + l, (j, l) => j * w * c + l)
}

function refBilinear(src: Float32Array, sw: number, sh: number, c: number, w: number, h: number): Float32Array {
  if (sw === w && sh === h) return src.slice()
  const spot = (i: number, n: number, m: number): [number, number, number] => {
    const u = Math.min(n - 1, Math.max(0, (i + 0.5) * (n / m) - 0.5))
    return [Math.floor(u), Math.min(n - 1, Math.floor(u) + 1), u - Math.floor(u)]
  }
  return Float32Array.from({ length: w * h * c }, (_, i) => {
    const k = i % c
    const [x0, x1, tx] = spot(Math.floor(i / c) % w, sw, w)
    const [y0, y1, ty] = spot(Math.floor(i / c / w), sh, h)
    const v = (x: number, y: number): number => src[(y * sw + x) * c + k]
    return (v(x0, y0) * (1 - tx) + v(x1, y0) * tx) * (1 - ty) + (v(x0, y1) * (1 - tx) + v(x1, y1) * tx) * ty
  })
}

/** 뜨거운 화소: 밝은 이웃이 없거나, 서로만 밝은 짝 */
function refHot(src: Uint16Array, w: number, h: number, black: number): Uint16Array {
  const floor = HOT_FLOOR * (65535 - black) * 3
  const sum = (x: number, y: number): number => src[(y * w + x) * 3] + src[(y * w + x) * 3 + 1] + src[(y * w + x) * 3 + 2] - black * 3
  const around = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => [dx, dy])).filter(([dx, dy]) => dx || dy)
  const inner = (x: number, y: number): boolean => x > 0 && y > 0 && x < w - 1 && y < h - 1
  const bright = (x: number, y: number): number[][] => around.map(([dx, dy]) => [x + dx, y + dy]).filter(([a, b]) => sum(a, b) >= (sum(x, y) - floor) / HOT_RATIO)
  const out = src.slice()
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      if (sum(x, y) <= floor) continue
      const near = bright(x, y)
      if (near.length > 1) continue
      if (near.length === 1) {
        const [a, b] = near[0]
        if (!inner(a, b) || sum(a, b) <= floor) continue
        const back = bright(a, b)
        if (back.length !== 1 || back[0][0] !== x || back[0][1] !== y) continue
      }
      const use = around.map(([dx, dy]) => [x + dx, y + dy]).filter(([a, b]) => !near.some(([p, q]) => p === a && q === b))
      for (let c = 0; c < 3; c++) out[(y * w + x) * 3 + c] = Math.round(use.reduce((s, [a, b]) => s + src[(b * w + a) * 3 + c], 0) / use.length)
    }
  return out
}

describe('빠른 계산 = 곧이곧대로 한 계산', () => {
  it('가우스 흐림', () => fc.assert(fc.property(size, size, ch, fc.double({ min: 0, max: 30, noNaN: true }), seed, (w, h, c, s, n) => {
    const src = noise(w * h * c, n)
    expect(gauss(src, w, h, c, s)).toEqual(refGauss(src, w, h, c, s))
  })))

  it('넓이 평균(가리기 · 대신 판)', () => fc.assert(fc.property(size, size, size, size, ch, seed, (sw, sh, w, h, c, n) => {
    fc.pre(w <= sw && h <= sh)
    const src = noise(sw * sh * c, n)
    const want = refArea(src, sw, sh, c, w, h)
    expect(areaResize(src, sw, sh, c, w, h)).toEqual(want)
    if (c === 3) expect(areaResample({ width: sw, height: sh, data: src }, w, h).data).toEqual(want)
  })))

  it('겹선형', () => fc.assert(fc.property(size, size, size, size, ch, seed, (sw, sh, w, h, c, n) => {
    const src = noise(sw * sh * c, n)
    expect(bilinear(src, sw, sh, c, w, h)).toEqual(refBilinear(src, sw, sh, c, w, h))
  })))

  it('네 채널 줄이기는 한 채널씩 줄인 것과 같다', () => fc.assert(fc.property(size, size, size, size, seed, (w, h, nw, nh, n) => {
    fc.pre(nw <= w && nh <= h)
    const src = Uint8Array.from(noise(w * h * 4, n, 256))
    const all = shrinkArea(src, w, h, 4, nw, nh)
    for (let c = 0; c < 4; c++) expect(all.filter((_, i) => i % 4 === c)).toEqual(shrinkArea(src.filter((_, i) => i % 4 === c), w, h, 1, nw, nh))
  })))

  it('뜨거운 화소 지우기', () => fc.assert(fc.property(fc.integer({ min: 3, max: 14 }), fc.integer({ min: 3, max: 14 }), fc.constantFrom(0, 4096), fc.array(fc.tuple(fc.nat(), fc.integer({ min: 0, max: 65535 })), { maxLength: 12 }), seed, (w, h, black, hot, n) => {
    const src = Uint16Array.from(noise(w * h * 3, n, 900), (v) => v + black)
    for (const [p, v] of hot) src.fill(v, (p % (w * h)) * 3, (p % (w * h)) * 3 + 3)
    const want = refHot(src, w, h, black)
    suppressHotPixels(src, w, h, black)
    expect(src).toEqual(want)
  }), { numRuns: 500 }))
})
