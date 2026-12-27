// 자르기 · 부분 보정 계산(순수) 시험
import { describe, expect, it } from 'vitest'
import { defaultMask } from '../../src/core/defaults'
import { aspectValue, flipView, maxCrop, orientedToSource, outputToOriented, rotateView } from '../../src/core/geometry'
import type { CropRect, Geometry, LocalMask } from '../../src/core/types'
import { fitAspect, insideImage, moveCrop, resetGeometry, resizeCrop, rotateCrop, shrinkInside, swapAspect, swapCrop, type CropHandle } from '../../src/ui/overlays/cropMath'
import { ellipseLocal, ellipsePoint, featherRadial, maskWeightAt, moveMask, placeMask, resizeRadial, rotateRadial } from '../../src/ui/overlays/maskMath'

const W = 6016
const H = 4016
const FULL: CropRect = { x: 0, y: 0, w: 1, h: 1 }
const ratioOf = (c: CropRect): number => (c.w * W) / (c.h * H)
const geo = (over: Partial<Geometry> = {}): Geometry => ({ rotate90: 0, flipH: false, flipV: false, straighten: 0, vertical: 0, horizontal: 0, crop: FULL, aspect: null, ...over })

// 정해진 난수(시험이 매번 같게)
function rng(seed: number): () => number {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

describe('자르기 틀', () => {
  it('비율을 고르면 전체 틀에서 그 비율의 가장 큰 틀', () => {
    for (const a of ['1:1', '4:5', '5:4', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '2.35:1']) {
      const r = aspectValue(a, W, H) as number
      const c = fitAspect(FULL, W, H, 0, r)
      const best = maxCrop(W, H, 0, r)
      expect(ratioOf(c)).toBeCloseTo(r, 9)
      expect(insideImage(c, W, H, 0)).toBe(true)
      expect(c.w).toBeGreaterThan(best.w - 2e-4)
      expect(c.h).toBeGreaterThan(best.h - 2e-4)
    }
  })

  it('원본 비율은 전체 틀을 그대로 둔다', () => {
    expect(fitAspect(FULL, W, H, 0, W / H)).toEqual(FULL)
  })

  it('작은 틀에 비율을 주면 틀을 감싸는 크기로, 가장자리에서는 안으로 옮긴다', () => {
    const c = fitAspect({ x: 0.8, y: 0.4, w: 0.2, h: 0.1 }, W, H, 0, 1)
    expect(ratioOf(c)).toBeCloseTo(1, 9)
    expect(c.w * W).toBeCloseTo(0.2 * W, 3)
    expect(c.x + c.w).toBeCloseTo(1, 9)
    expect(insideImage(c, W, H, 0)).toBe(true)
  })

  it('기울인 채로도 어떤 끌기든 그림 밖으로 안 나간다', () => {
    const rand = rng(7)
    const handles: CropHandle[] = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se']
    for (let i = 0; i < 400; i++) {
      const deg = Math.round((rand() * 90 - 45) * 10) / 10
      const ratio = rand() < 0.5 ? null : [1, 1.5, 0.8, 16 / 9][Math.floor(rand() * 4)]
      let c = maxCrop(W, H, deg, ratio)
      c = shrinkInside(c, W, H, deg)
      expect(insideImage(c, W, H, deg)).toBe(true)
      for (let k = 0; k < 6; k++) {
        const pt = { x: rand() * 2 - 0.5, y: rand() * 2 - 0.5 }
        c = rand() < 0.3 ? moveCrop(c, rand() - 0.5, rand() - 0.5, W, H, deg) : resizeCrop(c, handles[Math.floor(rand() * 8)], pt, W, H, deg, ratio)
        expect(insideImage(c, W, H, deg)).toBe(true)
        expect(c.w).toBeGreaterThan(0)
        expect(c.h).toBeGreaterThan(0)
        if (ratio !== null) expect(ratioOf(c)).toBeCloseTo(ratio, 6)
      }
    }
  })

  it('가장자리로 끌면 정확히 0 · 1 에 닿는다', () => {
    const c = resizeCrop({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, 'se', { x: 3, y: 3 }, W, H, 0, null)
    expect(c).toEqual({ x: 0.2, y: 0.2, w: 0.8, h: 0.8 })
    expect(moveCrop(c, -5, -5, W, H, 0)).toEqual({ x: 0, y: 0, w: 0.8, h: 0.8 })
  })

  it('자유 끌기: 한 변만 바뀌고 맞은편은 그대로', () => {
    const s = { x: 0.2, y: 0.3, w: 0.4, h: 0.3 }
    const c = resizeCrop(s, 'w', { x: 0.1, y: 0.9 }, W, H, 0, null)
    expect(c.x).toBeCloseTo(0.1, 12)
    expect(c.x + c.w).toBeCloseTo(0.6, 12)
    expect(c.y).toBe(0.3)
    expect(c.h).toBe(0.3)
  })

  it('기울임을 바꿨다 되돌리면 틀이 돌아오고, 틀 가운데의 그림 내용은 그대로', () => {
    const start = { x: 0.1, y: 0.15, w: 0.5, h: 0.4 }
    const center = (c: CropRect, deg: number) => outputToOriented(geo({ straighten: deg, crop: c }), W, H, { x: 0.5, y: 0.5 })
    const c0 = center(start, 0)
    for (const deg of [3, -12.5, 30, 45, -45]) {
      const c = rotateCrop(start, 0, deg, W, H)
      expect(insideImage(c, W, H, deg)).toBe(true)
      expect(ratioOf(c)).toBeCloseTo(ratioOf(start), 6)
      const now = center(c, deg)
      expect(now.x).toBeCloseTo(c0.x, 9)
      expect(now.y).toBeCloseTo(c0.y, 9)
    }
    expect(rotateCrop(start, 0, 0, W, H)).toEqual(start)
  })

  it('가로 ↔ 세로', () => {
    expect(swapAspect('16:9', W, H)).toBe('9:16')
    expect(swapAspect('2.35:1', W, H)).toBe('1:2.35')
    expect(swapAspect('original', 6000, 4000)).toBe('2:3')
    const c = swapCrop({ x: 0.4, y: 0.4, w: 0.2, h: 0.2 }, W, H, 0)
    expect(ratioOf(c)).toBeCloseTo(1 / ratioOf({ x: 0, y: 0, w: 0.2, h: 0.2 }), 6)
    expect(insideImage(swapCrop(FULL, W, H, 0), W, H, 0)).toBe(true)
  })

  it('처음으로: 돌리고 뒤집은 부분 보정이 제자리로', () => {
    const mask: LocalMask = { ...defaultMask('radial', 'a'), x0: 0.3, y0: 0.2, x1: 0.3, y1: 0.2, rx: 0.1, ry: 0.25, angle: 20 }
    let cur = { geometry: geo({ straighten: 7, crop: { x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, aspect: '1:1' }), masks: [mask] }
    cur = rotateView(cur.geometry, cur.masks, 1)
    cur = flipView(cur.geometry, cur.masks, 'h')
    cur = rotateView(cur.geometry, cur.masks, 1)
    cur = flipView(cur.geometry, cur.masks, 'v')
    cur = rotateView(cur.geometry, cur.masks, -1)
    const back = resetGeometry(cur.geometry, cur.masks)
    expect(back.geometry).toEqual(geo())
    const m = back.masks[0]
    expect(m.x0).toBeCloseTo(0.3, 9)
    expect(m.y0).toBeCloseTo(0.2, 9)
    expect(m.rx).toBeCloseTo(0.1, 9)
    expect(m.ry).toBeCloseTo(0.25, 9)
    // 타원은 180도 돌려도 같다
    expect(((m.angle - 20) % 180 + 180) % 180).toBeCloseTo(0, 6)
  })
})

describe('부분 보정 범위', () => {
  const o = { width: W, height: H }

  it('선형: 시작 100% · 가운데 50% · 끝 0%, 경계는 선분에 수직', () => {
    const m: LocalMask = { ...defaultMask('linear', 'l'), x0: 0.3, y0: 0.2, x1: 0.6, y1: 0.7 }
    expect(maskWeightAt(m, o, { x: 0.3, y: 0.2 })).toBeCloseTo(1, 9)
    expect(maskWeightAt(m, o, { x: 0.6, y: 0.7 })).toBeCloseTo(0, 9)
    expect(maskWeightAt(m, o, { x: 0.45, y: 0.45 })).toBeCloseTo(0.5, 9)
    // 가운데를 지나 화소 공간에서 수직인 방향
    const dx = 0.3 * W
    const dy = 0.5 * H
    expect(maskWeightAt(m, o, { x: 0.45 - (dy * 0.1) / W, y: 0.45 + (dx * 0.1) / H })).toBeCloseTo(0.5, 9)
    expect(maskWeightAt({ ...m, invert: true }, o, { x: 0.3, y: 0.2 })).toBeCloseTo(0, 9)
  })

  it('원형: 축 끝 0%, 안쪽 테두리 100%, 기울기는 시계 방향', () => {
    const m: LocalMask = { ...defaultMask('radial', 'r'), x0: 0.5, y0: 0.5, rx: 0.3, ry: 0.1, angle: 30, feather: 40 }
    const tip = ellipsePoint(m, o, 1, 0)
    // rx 축 끝은 화면에서 오른쪽 아래(시계 방향 30도)
    expect(Math.atan2((tip.y - 0.5) * H, (tip.x - 0.5) * W)).toBeCloseTo((30 * Math.PI) / 180, 9)
    expect(maskWeightAt(m, o, tip)).toBeCloseTo(0, 9)
    expect(maskWeightAt(m, o, ellipsePoint(m, o, 0.6, 0))).toBeCloseTo(1, 9)
    expect(maskWeightAt(m, o, ellipsePoint(m, o, 0, -0.8))).toBeCloseTo(0.5, 9)
    const l = ellipseLocal(m, o, ellipsePoint(m, o, 0.3, -0.7))
    expect(l.x).toBeCloseTo(0.3, 9)
    expect(l.y).toBeCloseTo(-0.7, 9)
  })

  it('손잡이 끌기 → 값', () => {
    const m: LocalMask = { ...defaultMask('radial', 'r'), x0: 0.5, y0: 0.5, rx: 0.2, ry: 0.1, angle: 20, feather: 50 }
    expect(resizeRadial(m, o, 'x', ellipsePoint(m, o, -1.5, 0.4), false).rx).toBeCloseTo(0.3, 9)
    expect(resizeRadial(m, o, 'y', ellipsePoint(m, o, 0.2, 2), false).ry).toBeCloseTo(0.2, 9)
    const both = resizeRadial(m, o, 'x', ellipsePoint(m, o, 0.5, 0), true)
    expect(both.rx).toBeCloseTo(0.1, 9)
    expect(both.ry).toBeCloseTo(0.05, 9)
    expect(rotateRadial(m, o, ellipsePoint({ ...m, angle: 65 }, o, 2, 0), false).angle).toBeCloseTo(65, 6)
    expect(rotateRadial(m, o, ellipsePoint({ ...m, angle: 65 }, o, -2, 0), false, true).angle).toBeCloseTo(65, 6)
    expect(rotateRadial(m, o, ellipsePoint({ ...m, angle: 37 }, o, 2, 0), true).angle).toBe(30)
    expect(featherRadial(m, o, ellipsePoint(m, o, 0.7 * Math.SQRT1_2, -0.7 * Math.SQRT1_2)).feather).toBe(30)
    expect(moveMask(m, { x: 0.1, y: 0.9 })).toEqual({ x0: 0.1, y0: 0.9, x1: 0.1, y1: 0.9 })
    const lin: LocalMask = { ...defaultMask('linear', 'l'), x0: 0.2, y0: 0.2, x1: 0.4, y1: 0.6 }
    const moved = moveMask(lin, { x: 0.5, y: 0.5 })
    expect(moved.x0).toBeCloseTo(0.4, 12)
    expect(moved.y1).toBeCloseTo(0.7, 12)
  })

  it('새 부분 보정은 보이는 그림 가운데에', () => {
    const g = geo({ rotate90: 1, straighten: 8, crop: { x: 0.3, y: 0.1, w: 0.4, h: 0.5 } })
    const r = placeMask('radial', g, W, H)
    const c = outputToOriented(g, W, H, { x: 0.5, y: 0.5 })
    expect(r.x0).toBeCloseTo(c.x, 12)
    expect(r.y0).toBeCloseTo(c.y, 12)
    expect(r.angle).toBe(-8)
    const lin = placeMask('linear', geo(), W, H)
    expect(lin).toEqual({ x0: 0.5, y0: 0.2, x1: 0.5, y1: 0.6 })
    // 원본 좌표로도 그림 안
    const src = orientedToSource(g, { x: r.x0 as number, y: r.y0 as number })
    expect(src.x).toBeGreaterThan(0)
    expect(src.x).toBeLessThan(1)
  })
})
