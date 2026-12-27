// 자르기 틀 계산(cropMath)이 원근에서도 틀을 그림 안에 둔다 · 원근 0 에서는 예전 값
import { describe, expect, it } from 'vitest'
import { defaultParams } from '../../src/core/defaults'
import { VIEW_REACH, cropInside, maxCrop, planeToOriented, shrinkCrop, type Tilt } from '../../src/core/geometry'
import type { CropRect, Geometry } from '../../src/core/types'
import { fitAspect, insideImage, moveCrop, resizeCrop, rotateCrop, shrinkInside, swapCrop, type CropHandle } from '../../src/ui/overlays/cropMath'

const W = 4016
const H = 6016
const geo = (over: Partial<Geometry> = {}): Geometry => ({ ...defaultParams().geometry, ...over })
const TILTS: Geometry[] = [geo({ vertical: 15.84, straighten: 6.67 }), geo({ vertical: -22, horizontal: 9, straighten: -4 }), geo({ horizontal: 30 }), geo({ vertical: 30, horizontal: -30, straighten: 20 })]
const HANDLES: CropHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
const rnd = (i: number, k: number): number => (((Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1) + 1) % 1
// 판정 여유(화소의 1/1000 쯤)
const LOOSE = 1e-6
// 그림 안 + 자르기 화면에 보이는 범위 안
const inside = (c: CropRect, t: Tilt): boolean =>
  cropInside(c, W, H, t, LOOSE) && c.x >= 0.5 - VIEW_REACH - LOOSE && c.y >= 0.5 - VIEW_REACH - LOOSE && c.x + c.w <= 0.5 + VIEW_REACH + LOOSE && c.y + c.h <= 0.5 + VIEW_REACH + LOOSE

describe('cropMath + 원근', () => {
  it('옮기기: 어디로 끌어도 틀은 그림 안, 크기는 그대로(가장자리에서 미끄러진다)', () => {
    for (const t of TILTS) {
      const start = shrinkCrop({ x: 0.3, y: 0.3, w: 0.4, h: 0.4 }, W, H, t, 0)
      for (let i = 0; i < 60; i++) {
        const c = moveCrop(start, (rnd(i, 1) - 0.5) * 3, (rnd(i, 2) - 0.5) * 3, W, H, t)
        expect(inside(c, t)).toBe(true)
        expect(c.w).toBeCloseTo(start.w, 6)
        expect(c.h).toBeCloseTo(start.h, 6)
      }
      // 아주 멀리 끌어도 보이는 범위(VIEW_REACH)를 넘지 않는다
      expect(inside(moveCrop(start, 40, -40, W, H, t), t)).toBe(true)
      // 조금 옮기면 그만큼 간다
      const near = moveCrop(start, 0.01, -0.01, W, H, t)
      expect(near.x).toBeCloseTo(start.x + 0.01, 9)
      expect(near.y).toBeCloseTo(start.y - 0.01, 9)
    }
  })
  it('손잡이: 자유 · 비율 고정 모두 그림 안, 비율 유지', () => {
    for (const t of TILTS) {
      const start = shrinkCrop({ x: 0.35, y: 0.35, w: 0.3, h: 0.3 }, W, H, t, 0)
      for (const handle of HANDLES)
        for (let i = 0; i < 12; i++) {
          const pt = { x: (rnd(i, 3) - 0.5) * 4 + 0.5, y: (rnd(i, 4) - 0.5) * 4 + 0.5 }
          const free = resizeCrop(start, handle, pt, W, H, t, null)
          expect(inside(free, t)).toBe(true)
          const locked = resizeCrop(start, handle, pt, W, H, t, 1)
          expect(inside(locked, t)).toBe(true)
          expect((locked.w * W) / (locked.h * H)).toBeCloseTo(1, 4)
        }
    }
  })
  it('비율 맞추기 · 가로세로 바꾸기: 그림 안에서 가장 크게', () => {
    for (const t of TILTS) {
      const start = shrinkCrop({ x: 0.3, y: 0.3, w: 0.4, h: 0.4 }, W, H, t, 0)
      for (const ratio of [1, 16 / 9, 4 / 5]) {
        const c = fitAspect(start, W, H, t, ratio)
        expect(inside(c, t)).toBe(true)
        expect((c.w * W) / (c.h * H)).toBeCloseTo(ratio, 4)
        expect(c.w * c.h).toBeGreaterThan(0)
      }
      const sw = swapCrop(start, W, H, t)
      expect(inside(sw, t)).toBe(true)
      expect((sw.w * W) / (sw.h * H)).toBeCloseTo((start.h * H) / (start.w * W), 3)
      // 그림보다 큰 틀을 바라면 어디에든 들어가는 크기로 줄인다
      const big = fitAspect({ x: -1, y: -1, w: 3, h: 3 }, W, H, t, 1)
      expect(inside(big, t)).toBe(true)
      expect(big.w * W).toBeGreaterThan(maxCrop(W, H, t, 1).w * W * 0.9)
    }
  })
  it('원근 바꾸기(rotateCrop): 내용 중심 · 비율을 지키고, 되돌아오면 처음 틀', () => {
    const base: Required<Tilt> = { straighten: 2, vertical: 0, horizontal: 0 }
    const start: CropRect = { x: 0.02, y: 0.02, w: 0.9, h: 0.94 }
    expect(insideImage(start, W, H, base)).toBe(false)
    const safe = shrinkInside(start, W, H, base)
    const content = planeToOriented(W, H, base, { x: safe.x + safe.w / 2, y: safe.y + safe.h / 2 })
    for (const v of [5, 10, 20, 30]) {
      const to = { ...base, vertical: v }
      const c = rotateCrop(safe, base, to, W, H)
      expect(insideImage(c, W, H, to)).toBe(true)
      expect(c.w / c.h).toBeCloseTo(safe.w / safe.h, 6)
      const now = planeToOriented(W, H, to, { x: c.x + c.w / 2, y: c.y + c.h / 2 })
      expect(now.x).toBeCloseTo(content.x, 6)
      expect(now.y).toBeCloseTo(content.y, 6)
      // 기준 틀보다 커지지 않는다(가장 큰 넓이를 찾지 않는다)
      expect(c.w).toBeLessThanOrEqual(safe.w + 1e-9)
    }
    expect(rotateCrop(safe, base, base, W, H)).toBe(safe)
    expect(rotateCrop(safe, { ...base, vertical: 10 }, { ...base, vertical: 10 }, W, H)).toBe(safe)
  })
  it('원근 0 이면 숫자만 넘기던 때와 같은 값', () => {
    const start: CropRect = { x: 0.2, y: 0.2, w: 0.5, h: 0.5 }
    for (const deg of [0, 7, -20]) {
      const g = geo({ straighten: deg })
      expect(shrinkInside(start, W, H, g)).toEqual(shrinkInside(start, W, H, deg))
      expect(moveCrop(start, 0.4, -0.3, W, H, g)).toEqual(moveCrop(start, 0.4, -0.3, W, H, deg))
      expect(resizeCrop(shrinkInside(start, W, H, deg), 'se', { x: 2, y: 2 }, W, H, g, 1)).toEqual(resizeCrop(shrinkInside(start, W, H, deg), 'se', { x: 2, y: 2 }, W, H, deg, 1))
      expect(fitAspect(start, W, H, g, 16 / 9)).toEqual(fitAspect(start, W, H, deg, 16 / 9))
      expect(swapCrop(start, W, H, g)).toEqual(swapCrop(start, W, H, deg))
      expect(rotateCrop(shrinkInside(start, W, H, 0), geo(), g, W, H)).toEqual(rotateCrop(shrinkInside(start, W, H, 0), 0, deg, W, H))
    }
  })
  it('귀퉁이 틀 + 센 원근 · 긴 파노라마: 던지지 않고 틀은 그림 안', () => {
    let seed = 99
    const next = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 4294967296
    }
    const R = (a: number, b: number): number => a + (b - a) * next()
    const sg = (): number => (next() < 0.5 ? -1 : 1)
    const SIZES: Array<[number, number]> = [[6016, 4016], [4016, 6016], [4032, 3024], [1200, 800], [4000, 500], [1080, 2400]]
    const zero = { straighten: 0, vertical: 0, horizontal: 0 }
    for (const [w0, h0] of SIZES) {
      const ok = (c: CropRect, t: Tilt): boolean =>
        cropInside(c, w0, h0, t, LOOSE) && c.x >= 0.5 - VIEW_REACH - LOOSE && c.y >= 0.5 - VIEW_REACH - LOOSE && c.x + c.w <= 0.5 + VIEW_REACH + LOOSE && c.y + c.h <= 0.5 + VIEW_REACH + LOOSE
      for (let i = 0; i < 600; i++) {
        const corner = i % 2 === 0
        const w = corner ? R(0.05, 0.2) : R(0.05, 0.5)
        const h = corner ? R(0.05, 0.2) : R(0.05, 0.5)
        const start: CropRect = corner
          ? { x: next() < 0.5 ? R(0, 0.05) : 1 - w - R(0, 0.05), y: next() < 0.5 ? R(0, 0.05) : 1 - h - R(0, 0.05), w, h }
          : shrinkCrop({ x: R(0, 0.7), y: R(0, 0.7), w, h }, w0, h0, 0)
        const t = corner ? { straighten: R(-15, 15), vertical: sg() * R(20, 30), horizontal: sg() * R(20, 30) } : { straighten: R(-45, 45), vertical: R(-30, 30), horizontal: R(-30, 30) }
        const c = rotateCrop(start, zero, t, w0, h0)
        expect(ok(c, t)).toBe(true)
        expect(c.w).toBeGreaterThan(0)
        expect(c.h).toBeGreaterThan(0)
      }
    }
    // 검토에서 멈춘 값
    const a = rotateCrop({ x: 0.001, y: 0.875, w: 0.098, h: 0.09 }, zero, { straighten: 0, vertical: 30, horizontal: 24.9 }, 1200, 800)
    expect(cropInside(a, 1200, 800, { straighten: 0, vertical: 30, horizontal: 24.9 }, LOOSE)).toBe(true)
    const b = rotateCrop({ x: 0.837, y: 0.713, w: 0.163, h: 0.166 }, { straighten: 0, vertical: -3, horizontal: 0 }, { straighten: -37, vertical: -3, horizontal: 0 }, 4000, 500)
    expect(cropInside(b, 4000, 500, { straighten: -37, vertical: -3, horizontal: 0 }, LOOSE)).toBe(true)
  })
})
