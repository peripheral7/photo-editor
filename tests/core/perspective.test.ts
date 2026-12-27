// 원근(사영) 좌표 — 왕복 · 원근 0 되돌림 · 부호 · 틀이 그림 안 · 돌리기/뒤집기
import { describe, expect, it } from 'vitest'
import { SLIDERS, defaultParams } from '../../src/core/defaults'
import {
  PERSP_FOCAL,
  PERSP_MAX,
  carryCrop,
  cropInside,
  fitCrop,
  flipView,
  hasPerspective,
  imageQuad,
  maxCrop,
  orientedToOutput,
  orientedToPlane,
  orientedToSource,
  outputSize,
  outputToOriented,
  outputToOrientedMatrix,
  outputToSourceMatrix,
  planeToOriented,
  quadContains,
  rotateView,
  rotatedBounds,
  shrinkCrop,
  type Pt,
  type Tilt,
} from '../../src/core/geometry'
import { sanitizeParams } from '../../src/core/params'
import type { CropRect, Geometry, LocalMask } from '../../src/core/types'

const W = 4016
const H = 6016
const FULL: CropRect = { x: 0, y: 0, w: 1, h: 1 }
const geo = (over: Partial<Geometry> = {}): Geometry => ({ ...defaultParams().geometry, ...over })

const TILTS: Tilt[] = [
  { straighten: 0, vertical: 12, horizontal: 0 },
  { straighten: 6.67, vertical: 15.84, horizontal: 0 },
  { straighten: -9, vertical: -20, horizontal: 7 },
  { straighten: 30, vertical: 30, horizontal: -30 },
  { straighten: 0, vertical: 0, horizontal: 18 },
]

const PTS: Pt[] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 0.5, y: 0.5 },
  { x: 0.13, y: 0.87 },
  { x: 0.9, y: 0.4 },
]

// 선분이 세로축과 이루는 각(도, 부호 있음: 아래로 갈수록 오른쪽이면 +)
const lean = (a: Pt, b: Pt, w: number, h: number): number => (Math.atan2((b.x - a.x) * w, (b.y - a.y) * h) * 180) / Math.PI

describe('원근: 왕복', () => {
  it('outputToOriented ∘ orientedToOutput = 항등', () => {
    for (const t of TILTS)
      for (const rot of [0, 1, 2, 3] as const) {
        const g = geo({ ...t, rotate90: rot, flipH: rot === 1, crop: { x: 0.2, y: 0.25, w: 0.5, h: 0.4 } })
        for (const p of PTS) {
          const o = outputToOriented(g, W, H, p)
          const back = orientedToOutput(g, W, H, o)
          expect(back.x).toBeCloseTo(p.x, 9)
          expect(back.y).toBeCloseTo(p.y, 9)
        }
      }
  })
  it('행렬 = 함수(z 나눗셈)', () => {
    for (const t of TILTS) {
      const g = geo({ ...t, rotate90: 3, flipV: true, crop: { x: 0.1, y: 0.3, w: 0.6, h: 0.5 } })
      const m = outputToOrientedMatrix(g, W, H)
      const ms = outputToSourceMatrix(g, W, H)
      for (const p of PTS) {
        const o = outputToOriented(g, W, H, p)
        const z = m[2] * p.x + m[5] * p.y + m[8]
        expect(z).toBeGreaterThan(0)
        expect((m[0] * p.x + m[3] * p.y + m[6]) / z).toBeCloseTo(o.x, 9)
        expect((m[1] * p.x + m[4] * p.y + m[7]) / z).toBeCloseTo(o.y, 9)
        const s = orientedToSource(g, o)
        const zs = ms[2] * p.x + ms[5] * p.y + ms[8]
        expect(zs).toBeCloseTo(z, 12)
        expect((ms[0] * p.x + ms[3] * p.y + ms[6]) / zs).toBeCloseTo(s.x, 9)
        expect((ms[1] * p.x + ms[4] * p.y + ms[7]) / zs).toBeCloseTo(s.y, 9)
      }
    }
  })
  it('그림 한가운데는 결과 평면의 (0.5, 0.5)', () => {
    for (const t of TILTS) {
      const c = orientedToPlane(W, H, t, { x: 0.5, y: 0.5 })
      expect(c.x).toBeCloseTo(0.5, 12)
      expect(c.y).toBeCloseTo(0.5, 12)
      const o = planeToOriented(W, H, t, { x: 0.5, y: 0.5 })
      expect(o.x).toBeCloseTo(0.5, 12)
      expect(o.y).toBeCloseTo(0.5, 12)
    }
  })
})

describe('원근 0 = 예전 식', () => {
  // 2차까지 쓰던 식 그대로
  const rad = (d: number): number => (d * Math.PI) / 180
  const oldOut = (g: Geometry, p: Pt): Pt => {
    const qx = (g.crop.x + p.x * g.crop.w - 0.5) * W
    const qy = (g.crop.y + p.y * g.crop.h - 0.5) * H
    const c = Math.cos(rad(g.straighten))
    const s = Math.sin(rad(g.straighten))
    return { x: (c * qx + s * qy) / W + 0.5, y: (-s * qx + c * qy) / H + 0.5 }
  }
  const oldMatrix = (g: Geometry): number[] => {
    const c = Math.cos(rad(g.straighten))
    const s = Math.sin(rad(g.straighten))
    const { x, y, w, h } = g.crop
    return [c * w, (-s * w * W) / H, 0, (s * h * H) / W, c * h, 0, c * (x - 0.5) + (s * (y - 0.5) * H) / W + 0.5, (-s * (x - 0.5) * W) / H + c * (y - 0.5) + 0.5, 1]
  }
  const oldBounds = (deg: number): CropRect => {
    const c = Math.abs(Math.cos(rad(deg)))
    const s = Math.abs(Math.sin(rad(deg)))
    const hw = (c * W + s * H) / 2
    const hh = (s * W + c * H) / 2
    return { x: 0.5 - hw / W, y: 0.5 - hh / H, w: (2 * hw) / W, h: (2 * hh) / H }
  }
  it('숫자가 비트까지 같다(행렬 · 점 · 감싸는 사각형)', () => {
    for (const deg of [0, 7, -13.3, 45]) {
      const g = geo({ straighten: deg, crop: { x: 0.2, y: 0.25, w: 0.5, h: 0.4 } })
      expect(hasPerspective(g)).toBe(false)
      expect([...outputToOrientedMatrix(g, W, H)]).toEqual(oldMatrix(g))
      for (const p of PTS) expect(outputToOriented(g, W, H, p)).toEqual(oldOut(g, p))
      expect(rotatedBounds(W, H, g)).toEqual(oldBounds(deg))
      // 숫자만 넘기던 옛 부르기도 같은 값
      expect(rotatedBounds(W, H, deg)).toEqual(oldBounds(deg))
      expect(maxCrop(W, H, deg, null)).toEqual(maxCrop(W, H, g, null))
    }
  })
  it('원근 식에 0 을 넣어도 같은 자리(사영 식이 예전 식을 품는다)', () => {
    for (const deg of [0, 7, -13.3]) {
      const t = { straighten: deg, vertical: 0, horizontal: 0 }
      for (const p of PTS) {
        const a = planeToOriented(W, H, t, p)
        const b = oldOut(geo({ straighten: deg }), p)
        expect(a.x).toBeCloseTo(b.x, 12)
        expect(a.y).toBeCloseTo(b.y, 12)
      }
    }
  })
  it('아주 작은 원근은 원근 0 과 이어진다', () => {
    const a = outputToOriented(geo({ straighten: 5, vertical: 1e-6 }), W, H, { x: 0.1, y: 0.9 })
    const b = outputToOriented(geo({ straighten: 5 }), W, H, { x: 0.1, y: 0.9 })
    expect(a.x).toBeCloseTo(b.x, 7)
    expect(a.y).toBeCloseTo(b.y, 7)
  })
  it('옛 저장 값(원근 없음)은 0 으로 읽고, 넘치는 값은 한계 안으로', () => {
    const old = sanitizeParams({ geometry: { rotate90: 1, flipH: false, flipV: false, straighten: 3, crop: FULL, aspect: null } })
    expect(old.geometry.vertical).toBe(0)
    expect(old.geometry.horizontal).toBe(0)
    expect(old.geometry.straighten).toBe(3)
    const big = sanitizeParams({ geometry: { vertical: 80, horizontal: -80 } })
    expect(big.geometry.vertical).toBe(PERSP_MAX)
    expect(big.geometry.horizontal).toBe(-PERSP_MAX)
    expect(SLIDERS['geometry.vertical']).toMatchObject({ min: -30, max: 30, def: 0 })
    expect(SLIDERS['geometry.horizontal']).toMatchObject({ min: -30, max: 30, def: 0 })
    // 값이 빠진 객체가 그대로 들어와도 0 으로 읽는다
    const bare = { rotate90: 0, flipH: false, flipV: false, straighten: 4, crop: FULL, aspect: null } as unknown as Geometry
    expect(outputToOriented(bare, W, H, { x: 0.3, y: 0.3 })).toEqual(outputToOriented(geo({ straighten: 4 }), W, H, { x: 0.3, y: 0.3 }))
  })
})

describe('원근: 부호', () => {
  // 합성 사다리꼴: 그림 속 건물의 두 세로 모서리
  const down: [Pt, Pt][] = [
    // 내려다본 사진 — 위가 벌어진다(도로 사진 5.NEF 의 아파트가 이쪽)
    [{ x: 0.2, y: 0.1 }, { x: 0.3, y: 0.9 }],
    [{ x: 0.8, y: 0.1 }, { x: 0.7, y: 0.9 }],
  ]
  const up: [Pt, Pt][] = [
    // 올려다본 사진 — 위가 좁아진다
    [{ x: 0.3, y: 0.1 }, { x: 0.2, y: 0.9 }],
    [{ x: 0.7, y: 0.1 }, { x: 0.8, y: 0.9 }],
  ]
  const leans = (lines: [Pt, Pt][], vertical: number, horizontal = 0): number[] =>
    lines.map(([a, b]) => {
      const g = geo({ vertical, horizontal })
      return lean(orientedToOutput(g, W, H, a), orientedToOutput(g, W, H, b), W, H)
    })
  const worst = (v: number[]): number => Math.max(...v.map(Math.abs))

  it('양수 vertical 은 위가 벌어진(내려다본) 건물을 세운다', () => {
    const before = worst(leans(down, 0))
    expect(worst(leans(down, 10))).toBeLessThan(before * 0.6)
    expect(worst(leans(down, -10))).toBeGreaterThan(before * 1.3)
  })
  it('음수 vertical 은 위가 좁아진(올려다본) 건물을 세운다', () => {
    const before = worst(leans(up, 0))
    expect(worst(leans(up, -10))).toBeLessThan(before * 0.6)
    expect(worst(leans(up, 10))).toBeGreaterThan(before * 1.3)
  })
  it('양수 vertical 은 결과에서 위쪽을 좁히고 아래쪽을 넓힌다', () => {
    const g = geo({ vertical: 12 })
    const width = (y: number): number => orientedToOutput(g, W, H, { x: 1, y }).x - orientedToOutput(g, W, H, { x: 0, y }).x
    expect(width(0)).toBeLessThan(width(1))
    const q = imageQuad(W, H, g)
    expect(q[1].x - q[0].x).toBeLessThan(q[2].x - q[3].x)
  })
  it('양수 horizontal 은 결과에서 오른쪽을 좁힌다(오른쪽이 벌어진 그림을 편다)', () => {
    const g = geo({ horizontal: 12 })
    const height = (x: number): number => orientedToOutput(g, W, H, { x, y: 1 }).y - orientedToOutput(g, W, H, { x, y: 0 }).y
    expect(height(1)).toBeLessThan(height(0))
  })
  it('도로 사진(5.NEF) 기준선: 기울임 6.67 · 수직 15.84 에서 세로선 · 가로선이 2도 안으로 선다', () => {
    // 계약서 8-5 의 기준선(1339 × 2005 미리보기 화소 → 방향 잡은 그림 0..1)
    const PW = 1339
    const PH = 2005
    const V = [
      [50, 250, 98, 505],
      [25, 465, 62, 615],
      [95, 665, 130, 845],
    ]
    const Hs = [
      [665, 1100, 1240, 1045],
      [680, 1250, 1250, 1180],
    ]
    const dev = (g: Geometry): { v: number[]; h: number[] } => {
      const at = (x: number, y: number): Pt => orientedToOutput(g, W, H, { x: x / PW, y: y / PH })
      return {
        v: V.map(([x0, y0, x1, y1]) => lean(at(x0, y0), at(x1, y1), W, H)),
        h: Hs.map(([x0, y0, x1, y1]) => {
          const a = at(x0, y0)
          const b = at(x1, y1)
          return (Math.atan2((b.y - a.y) * H, (b.x - a.x) * W) * 180) / Math.PI
        }),
      }
    }
    const before = dev(geo())
    expect(worst(before.v)).toBeGreaterThan(10)
    const solved = dev(geo({ straighten: 6.67, vertical: 15.84 }))
    expect(worst(solved.v)).toBeLessThan(2)
    expect(worst(solved.h)).toBeLessThan(1)
    // 시제품(guided.py 'pr')의 남은 기울기와 같은 값
    expect(solved.v[0]).toBeCloseTo(-0.98, 1)
    expect(solved.v[1]).toBeCloseTo(1.87, 1)
    expect(solved.v[2]).toBeCloseTo(-0.94, 1)
    expect(solved.h[0]).toBeCloseTo(0.89, 1)
    expect(solved.h[1]).toBeCloseTo(-0.94, 1)
    // 부호를 뒤집으면 더 눕는다
    expect(worst(dev(geo({ straighten: 6.67, vertical: -15.84 })).v)).toBeGreaterThan(worst(before.v) - 6.67)
    // 약한 값(자동의 기본): 세로선이 원근만큼 덜 눕는다
    expect(worst(dev(geo({ straighten: 7.15, vertical: 2.5 })).v)).toBeLessThan(worst(dev(geo({ straighten: 7.15 })).v))
  })
  it('가상 초점: 같은 각도라도 초점이 긴 변의 0.8 배', () => {
    expect(PERSP_FOCAL).toBe(0.8)
    // 가운데 세로줄의 아래 끝: 그림 (0.5, 1) 이 평면에서 f (tan(a + b) - tan(a)) 만큼 내려간다, b = atan((H/2) / f)
    const a = (10 * Math.PI) / 180
    const f = PERSP_FOCAL * Math.max(W, H)
    const want = 0.5 + (f * (Math.tan(a + Math.atan(H / 2 / f)) - Math.tan(a))) / H
    expect(orientedToPlane(W, H, { straighten: 0, vertical: 10 }, { x: 0.5, y: 1 }).y).toBeCloseTo(want, 9)
  })
})

describe('원근: 틀', () => {
  const inQuad = (c: CropRect, t: Tilt, eps = 1e-3): boolean => {
    const q = imageQuad(W, H, t)
    return [
      { x: c.x, y: c.y },
      { x: c.x + c.w, y: c.y },
      { x: c.x + c.w, y: c.y + c.h },
      { x: c.x, y: c.y + c.h },
    ].every((p) => quadContains(q, p, eps))
  }
  it('그림 네 귀의 사각형은 볼록하고 그림 가운데를 품는다', () => {
    for (const t of TILTS) {
      const q = imageQuad(W, H, t)
      let sign = 0
      for (let i = 0; i < 4; i++) {
        const a = q[i]
        const b = q[(i + 1) % 4]
        const c = q[(i + 2) % 4]
        const cross = (b.x - a.x) * W * (c.y - b.y) * H - (b.y - a.y) * H * (c.x - b.x) * W
        expect(cross).not.toBe(0)
        if (sign === 0) sign = Math.sign(cross)
        expect(Math.sign(cross)).toBe(sign)
      }
      expect(quadContains(q, { x: 0.5, y: 0.5 })).toBe(true)
      expect(quadContains(q, { x: 30, y: 30 })).toBe(false)
      // 귀를 되돌리면 그림의 귀
      const back = planeToOriented(W, H, t, q[2])
      expect(back.x).toBeCloseTo(1, 9)
      expect(back.y).toBeCloseTo(1, 9)
    }
  })
  it('cropInside = 사각형 안', () => {
    for (const t of TILTS) {
      const b = rotatedBounds(W, H, t)
      let seen = 0
      for (let i = 0; i < 200; i++) {
        const r = (k: number): number => ((Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1 + 1) % 1
        const c: CropRect = { x: b.x + r(1) * b.w, y: b.y + r(2) * b.h, w: r(3) * b.w * 0.5, h: r(4) * b.h * 0.5 }
        const inside = cropInside(c, W, H, t, 0)
        if (inside) seen++
        // 판정이 갈리는 것은 경계 바로 위뿐
        if (inside !== inQuad(c, t, 0)) expect(inQuad(c, t, 1e-9) || !inQuad(c, t, -1e-9)).toBe(true)
      }
      expect(seen).toBeGreaterThan(0)
    }
  })
  it('maxCrop · fitCrop · shrinkCrop 의 틀은 그림 안, 비율은 그대로', () => {
    for (const t of TILTS) {
      for (const ratio of [null, 1, 16 / 9, 4 / 5]) {
        const c = maxCrop(W, H, t, ratio)
        expect(cropInside(c, W, H, t)).toBe(true)
        expect(inQuad(c, t)).toBe(true)
        expect((c.w * W) / (c.h * H)).toBeCloseTo(ratio ?? W / H, 6)
        expect(c.x + c.w / 2).toBeCloseTo(0.5, 9)
        // 더 키우면 밖
        const k = 1.01
        expect(cropInside({ x: 0.5 - (c.w * k) / 2, y: 0.5 - (c.h * k) / 2, w: c.w * k, h: c.h * k }, W, H, t)).toBe(false)
      }
      const f = fitCrop(FULL, W, H, t)
      expect(cropInside(f, W, H, t)).toBe(true)
      const start: CropRect = { x: 0.3, y: 0.35, w: 0.6, h: 0.6 }
      const s = shrinkCrop(start, W, H, t)
      expect(cropInside(s, W, H, t)).toBe(true)
      expect(inQuad(s, t)).toBe(true)
      expect(s.w / s.h).toBeCloseTo(start.w / start.h, 9)
      // 중심이 그림 안이면 중심은 그대로
      if (cropInside({ x: 0.6, y: 0.65, w: 1e-6, h: 1e-6 }, W, H, t)) {
        expect(s.x + s.w / 2).toBeCloseTo(0.6, 9)
        expect(s.y + s.h / 2).toBeCloseTo(0.65, 9)
      }
    }
  })
  it('원근을 걸면 전체 틀이 그림 밖으로 나가고, 줄인 틀은 안', () => {
    const t = { straighten: 0, vertical: 15, horizontal: 0 }
    expect(cropInside(FULL, W, H, t)).toBe(false)
    const s = shrinkCrop(FULL, W, H, t)
    expect(s.w).toBeLessThan(1)
    expect(s.w).toBeGreaterThan(0.8)
    expect(s.x + s.w / 2).toBeCloseTo(0.5, 9)
    expect(cropInside(s, W, H, t)).toBe(true)
  })
  it('carryCrop: 틀 가운데의 그림 내용 · 비율을 지키고, 되돌아오면 틀도 돌아온다', () => {
    const start: CropRect = { x: 0.15, y: 0.2, w: 0.5, h: 0.45 }
    const from = { straighten: 2, vertical: 0, horizontal: 0 }
    const content = planeToOriented(W, H, from, { x: start.x + start.w / 2, y: start.y + start.h / 2 })
    for (const to of TILTS) {
      const c = carryCrop(start, W, H, from, to)
      expect(cropInside(c, W, H, to)).toBe(true)
      expect(c.w / c.h).toBeCloseTo(start.w / start.h, 9)
      const now = planeToOriented(W, H, to, { x: c.x + c.w / 2, y: c.y + c.h / 2 })
      expect(now.x).toBeCloseTo(content.x, 9)
      expect(now.y).toBeCloseTo(content.y, 9)
      // 가장 큰 넓이를 찾아 옮기지 않는다: 크기가 늘지 않는다
      expect(c.w).toBeLessThanOrEqual(start.w + 1e-12)
    }
    expect(carryCrop(start, W, H, from, from)).toEqual(start)
    // 원근 0 사이에서는 기울임만 바꾸는 예전 동작과 같다(중심이 그림과 같이 돈다)
    const turned = carryCrop(start, W, H, 2, 9)
    const c0 = planeToOriented(W, H, { straighten: 9 }, { x: turned.x + turned.w / 2, y: turned.y + turned.h / 2 })
    expect(c0.x).toBeCloseTo(content.x, 9)
    expect(c0.y).toBeCloseTo(content.y, 9)
  })
  it('결과 크기는 틀 크기 그대로', () => {
    const g = geo({ vertical: 15, crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.75 } })
    expect(outputSize(g, W, H)).toEqual({ width: Math.round(0.8 * W), height: Math.round(0.75 * H) })
  })
})

describe('원근: 90도 돌리기 · 뒤집기', () => {
  const mask: LocalMask = {
    id: 'm',
    type: 'radial',
    on: true,
    invert: false,
    x0: 0.3,
    y0: 0.4,
    x1: 0.3,
    y1: 0.4,
    rx: 0.2,
    ry: 0.1,
    angle: 20,
    feather: 50,
    adj: { exposure: 0, contrast: 0, highlights: 0, shadows: 0, temp: 0, tint: 0, saturation: 0, clarity: 0 },
  }
  const SW = 600
  const SH = 400
  const source = (g: Geometry, p: Pt): Pt => orientedToSource(g, outputToOriented(g, SW, SH, p))
  const GEOS = [
    geo({ vertical: 12, crop: { x: 0.2, y: 0.25, w: 0.5, h: 0.4 } }),
    geo({ horizontal: -9, straighten: 4, crop: { x: 0.2, y: 0.25, w: 0.5, h: 0.4 } }),
    geo({ vertical: 14, horizontal: 8, straighten: -6, rotate90: 1, flipH: true, crop: { x: 0.3, y: 0.3, w: 0.4, h: 0.3 } }),
    geo({ vertical: 30, horizontal: 30, straighten: 10, crop: { x: 0.4, y: 0.4, w: 0.2, h: 0.2 } }),
  ]
  it('시계 방향으로 돌리면 결과가 통째로 돈다(같은 원본을 본다)', () => {
    for (const g0 of GEOS) {
      for (const dir of [1, -1] as const) {
        const g1 = rotateView(g0, [mask], dir).geometry
        for (const p of PTS) {
          // 시계 방향: 결과의 (u, v) 가 (1 - v, u) 로 간다
          const q = dir === 1 ? { x: 1 - p.y, y: p.x } : { x: p.y, y: 1 - p.x }
          const a = source(g0, p)
          const b = source(g1, q)
          expect(b.x).toBeCloseTo(a.x, 9)
          expect(b.y).toBeCloseTo(a.y, 9)
        }
      }
    }
  })
  it('한쪽 원근만 있으면 자리만 바뀐다', () => {
    const cw = rotateView(geo({ vertical: 12, straighten: 3 }), [], 1).geometry
    expect(cw).toMatchObject({ vertical: 0, horizontal: 12, straighten: 3 })
    const ccw = rotateView(geo({ vertical: 12, straighten: 3 }), [], -1).geometry
    expect(ccw).toMatchObject({ vertical: 0, horizontal: -12, straighten: 3 })
    const cw2 = rotateView(geo({ horizontal: 7 }), [], 1).geometry
    expect(cw2).toMatchObject({ vertical: -7, horizontal: 0 })
  })
  it('네 번 돌리면 제자리(값은 한계 안)', () => {
    for (const g0 of GEOS) {
      let cur = { geometry: g0, masks: [mask] }
      for (let i = 0; i < 4; i++) {
        cur = rotateView(cur.geometry, cur.masks, 1)
        expect(Math.abs(cur.geometry.vertical)).toBeLessThanOrEqual(PERSP_MAX)
        expect(Math.abs(cur.geometry.horizontal)).toBeLessThanOrEqual(PERSP_MAX)
      }
      expect(cur.geometry.vertical).toBeCloseTo(g0.vertical, 9)
      expect(cur.geometry.horizontal).toBeCloseTo(g0.horizontal, 9)
      expect(cur.geometry.straighten).toBeCloseTo(g0.straighten, 9)
      expect(cur.geometry.crop.x).toBeCloseTo(g0.crop.x, 9)
      expect(cur.masks[0].x0).toBeCloseTo(mask.x0, 9)
    }
  })
  it('뒤집으면 결과가 거울처럼 뒤집힌다(같은 원본을 본다)', () => {
    for (const g0 of GEOS) {
      for (const axis of ['h', 'v'] as const) {
        const g1 = flipView(g0, [mask], axis).geometry
        for (const p of PTS) {
          const q = axis === 'h' ? { x: 1 - p.x, y: p.y } : { x: p.x, y: 1 - p.y }
          const a = source(g0, p)
          const b = source(g1, q)
          expect(b.x).toBeCloseTo(a.x, 9)
          expect(b.y).toBeCloseTo(a.y, 9)
        }
        const back = flipView(g1, [], axis).geometry
        expect(back.vertical).toBe(g0.vertical)
        expect(back.horizontal).toBe(g0.horizontal)
      }
    }
    expect(flipView(geo({ vertical: 5, horizontal: 3 }), [], 'h').geometry).toMatchObject({ vertical: 5, horizontal: -3 })
    expect(flipView(geo({ vertical: 5, horizontal: 3 }), [], 'v').geometry).toMatchObject({ vertical: -5, horizontal: 3 })
  })
})
