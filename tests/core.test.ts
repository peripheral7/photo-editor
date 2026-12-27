import { describe, expect, it } from 'vitest'
import { baseCurve, buildCurveLut, curveLut, kelvinForTemp, solveWb, tempForKelvin, wbGains, luma } from '../src/core/color'
import { defaultParams, identityCurveSet } from '../src/core/defaults'
import { cropInside, fitCrop, flipView, maxCrop, orientedToOutput, orientedToSource, outputToOriented, outputToOrientedMatrix, outputToSourceMatrix, rotateView, rotatedBounds } from '../src/core/geometry'
import { getAt, sanitizeParams, setAt } from '../src/core/params'
import type { Geometry, LocalMask } from '../src/core/types'

describe('color', () => {
  it('wb 0,0 은 항등', () => expect(wbGains(0, 0)).toEqual([1, 1, 1]))
  it('temp + 는 따뜻하게, tint + 는 자홍', () => {
    const w = wbGains(40, 0)
    expect(w[0]).toBeGreaterThan(w[2])
    const m = wbGains(0, 40)
    expect(m[1]).toBeLessThan(m[0])
    expect(m[1]).toBeLessThan(m[2])
    expect(luma(...w)).toBeCloseTo(1, 5)
  })
  it('solveWb 는 wbGains 의 역', () => {
    for (const [t, n] of [[30, -20], [-60, 10], [80, 40], [-90, -50]] as const) {
      const g = wbGains(t, n)
      const s = solveWb([1 / g[0], 1 / g[1], 1 / g[2]])
      expect(Math.abs(s.temp - t)).toBeLessThanOrEqual(2)
      expect(Math.abs(s.tint - n)).toBeLessThanOrEqual(2)
    }
  })
  it('켈빈 왕복', () => {
    const t = tempForKelvin(5200, 3200)
    expect(kelvinForTemp(5200, t)).toBeCloseTo(3200, -2)
    expect(t).toBeLessThan(0)
  })
  it('기본 톤은 중간 회색 유지 · 단조 · 흰색 1', () => {
    expect(baseCurve(0.18, 1)).toBeGreaterThan(0.17)
    expect(baseCurve(0.18, 4)).toBeLessThan(0.21)
    expect(baseCurve(0.18, 4)).toBeGreaterThan(0.175)
    expect(baseCurve(4, 4)).toBeCloseTo(1, 6)
    expect(baseCurve(0, 4)).toBe(0)
    let prev = -1
    for (let x = 0; x <= 4; x += 0.01) { const y = baseCurve(x, 4); expect(y).toBeGreaterThanOrEqual(prev); prev = y }
  })
  it('기본 톤은 그림자를 누르고(발끝) 밝은 곳은 눌러 담는다(어깨)', () => {
    // 중간 회색 아래는 선보다 어둡고, 위는 1.0 을 넘는 값까지 순서대로 담는다
    expect(baseCurve(0.045, 4)).toBeLessThan(0.045 * 0.72)
    expect(baseCurve(0.045, 4)).toBeGreaterThan(0.045 * 0.4)
    expect(baseCurve(0.01, 4)).toBeGreaterThan(0.001)
    expect(baseCurve(1, 4)).toBeLessThan(0.86)
    expect(baseCurve(2, 4)).toBeGreaterThan(baseCurve(1, 4) + 0.08)
    expect(baseCurve(3.5, 4)).toBeLessThan(1)
  })
  it('곡선 표', () => {
    const id = curveLut([[0, 0], [1, 1]], 256)
    expect(id[128]).toBeCloseTo(128 / 255, 5)
    const s = curveLut([[0, 0], [0.25, 0.15], [0.75, 0.85], [1, 1]], 256)
    expect(s[64]).toBeLessThan(64 / 255)
    expect(s[192]).toBeGreaterThan(192 / 255)
    for (let i = 1; i < 256; i++) expect(s[i]).toBeGreaterThanOrEqual(s[i - 1])
    const lut = buildCurveLut([identityCurveSet(), identityCurveSet()], 64)
    expect(lut[63]).toBeCloseTo(1, 6)
    expect(lut[64 + 32]).toBeCloseTo(32 / 63, 5)
  })
})

describe('geometry', () => {
  const geo: Geometry = { ...defaultParams().geometry, rotate90: 1, flipH: true, straighten: 7, crop: { x: 0.2, y: 0.25, w: 0.5, h: 0.4 } }
  it('결과 ↔ 방향 잡은 그림 왕복', () => {
    const o = outputToOriented(geo, 600, 400, { x: 0.3, y: 0.8 })
    const back = orientedToOutput(geo, 600, 400, o)
    expect(back.x).toBeCloseTo(0.3, 9)
    expect(back.y).toBeCloseTo(0.8, 9)
  })
  it('행렬 = 함수', () => {
    const m = outputToOrientedMatrix(geo, 600, 400)
    const p = { x: 0.3, y: 0.8 }
    const o = outputToOriented(geo, 600, 400, p)
    expect(m[0] * p.x + m[3] * p.y + m[6]).toBeCloseTo(o.x, 9)
    expect(m[1] * p.x + m[4] * p.y + m[7]).toBeCloseTo(o.y, 9)
    const ms = outputToSourceMatrix(geo, 600, 400)
    const s = orientedToSource(geo, o)
    expect(ms[0] * p.x + ms[3] * p.y + ms[6]).toBeCloseTo(s.x, 9)
    expect(ms[1] * p.x + ms[4] * p.y + ms[7]).toBeCloseTo(s.y, 9)
  })
  it('기울이면 가장 큰 틀이 줄고 그림 안', () => {
    const c = maxCrop(600, 400, 10, null)
    expect(c.w).toBeLessThan(1)
    expect(cropInside(c, 600, 400, 10)).toBe(true)
    expect(cropInside({ x: 0, y: 0, w: 1, h: 1 }, 600, 400, 10)).toBe(false)
    const f = fitCrop({ x: 0, y: 0, w: 1, h: 1 }, 600, 400, 10)
    expect(cropInside(f, 600, 400, 10)).toBe(true)
    const b = rotatedBounds(600, 400, 10)
    expect(b.w).toBeGreaterThan(1)
  })
  it('네 번 돌리면 제자리 · 두 번 뒤집으면 제자리', () => {
    let g: { geometry: Geometry; masks: LocalMask[] } = { geometry: geo, masks: [] }
    for (let i = 0; i < 4; i++) g = rotateView(g.geometry, g.masks, 1)
    expect(g.geometry.rotate90).toBe(geo.rotate90)
    expect(g.geometry.crop.x).toBeCloseTo(geo.crop.x, 9)
    expect(g.geometry.crop.w).toBeCloseTo(geo.crop.w, 9)
    const f = flipView(flipView(geo, [], 'h').geometry, [], 'h').geometry
    expect(f.crop.x).toBeCloseTo(geo.crop.x, 9)
    expect({ ...f, crop: geo.crop }).toEqual(geo)
  })
  it('보이는 좌우 뒤집기: 결과의 왼쪽 점이 오른쪽 점의 원본을 본다', () => {
    const g0 = { ...defaultParams().geometry, rotate90: 1 as const }
    const g1 = flipView(g0, [], 'h').geometry
    const a = orientedToSource(g0, outputToOriented(g0, 600, 400, { x: 0.2, y: 0.3 }))
    const b = orientedToSource(g1, outputToOriented(g1, 600, 400, { x: 0.8, y: 0.3 }))
    expect(b.x).toBeCloseTo(a.x, 9)
    expect(b.y).toBeCloseTo(a.y, 9)
  })
})

describe('params', () => {
  it('경로 읽고 쓰기', () => {
    const p = defaultParams()
    const q = setAt(p, 'hsl.sat.3', 40)
    expect(getAt(q, 'hsl.sat.3')).toBe(40)
    expect(p.hsl.sat[3]).toBe(0)
    expect(q.light).toBe(p.light)
  })
  it('sanitize', () => {
    const s = sanitizeParams({ light: { exposure: 1.5, bogus: 3 }, hsl: { sat: [1, 2] }, look: { id: 'x' }, masks: 'no' })
    expect(s.light.exposure).toBe(1.5)
    expect(s.light.contrast).toBe(0)
    expect(s.hsl.sat).toEqual([1, 2, 0, 0, 0, 0, 0, 0])
    expect(s.look.id).toBe('x')
    expect(s.look.strength).toBe(100)
    expect(s.masks).toEqual([])
    expect(sanitizeParams(null)).toEqual(defaultParams())
  })
})
