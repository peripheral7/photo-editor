import { describe, expect, it } from 'vitest'
import { detectSegments, estimateUpright, solveGuides, uprightAmount, UPRIGHT } from '../../src/auto'
import type { GuideLine } from '../../src/auto'
import { orientedToPlane } from '../../src/core/geometry'
import { scene } from './uprightSynth'

// 도로 사진 기준선(계약서 8-5). 좌표는 1/3 크기 그림 1339 × 2005 화소, 원본은 4016 × 6016
const PW = 1339
const PH = 2005
const SIZE = { width: 4016, height: 6016 }
const ROAD: GuideLine[] = (
  [
    [50, 250, 98, 505, 'v'],
    [25, 465, 62, 615, 'v'],
    [95, 665, 130, 845, 'v'],
    [665, 1100, 1240, 1045, 'h'],
    [680, 1250, 1250, 1180, 'h'],
  ] as const
).map(([a, b, c, d, kind]) => ({ x0: a / PW, y0: b / PH, x1: c / PW, y1: d / PH, kind }))

/** 선이 결과 평면에서 수직(세로선) · 수평(가로선)에서 벗어난 각(도) */
function lean(g: GuideLine, tilt: { straighten: number; vertical: number; horizontal: number }, W = SIZE.width, H = SIZE.height): number {
  const p = orientedToPlane(W, H, tilt, { x: g.x0, y: g.y0 })
  const q = orientedToPlane(W, H, tilt, { x: g.x1, y: g.y1 })
  const dx = (q.x - p.x) * W
  const dy = (q.y - p.y) * H
  return ((g.kind === 'v' ? Math.atan(dx / dy) : Math.atan(dy / dx)) * 180) / Math.PI
}

describe('기준선 풀이', () => {
  it('도로 사진: 다 펴면 기울임 6.67 · 수직 15.84(양수 = 위가 벌어진 건물을 편다)', () => {
    const s = solveGuides(ROAD, SIZE)
    expect(s.ok).toBe(true)
    expect(s.lines).toEqual({ v: 3, h: 2 })
    expect(Math.abs(s.straighten - 6.67)).toBeLessThan(0.3)
    expect(Math.abs(s.vertical - 15.84)).toBeLessThan(0.3)
    expect(s.horizontal).toBe(0)
    // 남은 기울기 2도 안쪽
    for (const g of ROAD) expect(Math.abs(lean(g, s))).toBeLessThan(2)
  })

  it('원근을 묶으면 기울임을 다시 푼다: 2.5도 → 7.15, 5.5도 → 7.03', () => {
    const s = solveGuides(ROAD, SIZE)
    const a = uprightAmount(s, 'guides', 2.5 / s.vertical)
    expect(a.vertical).toBeCloseTo(2.5, 6)
    expect(Math.abs(a.straighten - 7.15)).toBeLessThan(0.3)
    const b = uprightAmount(s, 'guides', 5.5 / s.vertical)
    expect(Math.abs(b.straighten - 7.03)).toBeLessThan(0.3)
    // 기본 세기
    const d = uprightAmount(s, 'guides')
    expect(d.vertical).toBeCloseTo(s.vertical * UPRIGHT.GUIDE_PERSP_SHARE, 6)
    // 다 펴기 = 푼 값 그대로
    expect(uprightAmount(s, 'guides', 1)).toEqual({ straighten: s.straighten, vertical: s.vertical, horizontal: s.horizontal })
  })

  it("'auto' 는 기울기 위주: 원근은 15%, 3도 상한 · 'level' 은 원근 0", () => {
    const s = solveGuides(ROAD, SIZE)
    const a = uprightAmount(s, 'auto')
    expect(a.vertical).toBeCloseTo(s.vertical * UPRIGHT.AUTO_PERSP_SHARE, 6)
    expect(Math.abs(a.straighten - 7.15)).toBeLessThan(0.3)
    const big = uprightAmount({ ...s, vertical: 28, horizontal: -25 }, 'auto')
    expect(big.vertical).toBe(UPRIGHT.AUTO_PERSP_MAX)
    expect(big.horizontal).toBe(-UPRIGHT.AUTO_PERSP_MAX)
    const l = uprightAmount(s, 'level')
    expect(l.vertical).toBe(0)
    expect(l.horizontal).toBe(0)
    expect(Math.abs(l.straighten - 7)).toBeLessThan(0.5)
  })

  it('쓴 선이 없는 풀이(저장했다 읽은 값)는 다 편 기울임을 그대로 · 실패한 풀이는 0', () => {
    const s = solveGuides(ROAD, SIZE)
    const bare = { ...s, used: undefined }
    expect(uprightAmount(bare, 'auto').straighten).toBe(s.straighten)
    expect(uprightAmount({ ...s, ok: false }, 'auto')).toEqual({ straighten: 0, vertical: 0, horizontal: 0 })
  })

  it('선 수에 따라 푸는 값이 달라진다', () => {
    // 하나뿐 → 실패
    expect(solveGuides([ROAD[0]], SIZE)).toMatchObject({ ok: false, reason: 'few-lines' })
    // 가로 하나 + 세로 하나 → 기울임만
    const one = solveGuides([ROAD[0], ROAD[3]], SIZE)
    expect(one.ok).toBe(true)
    expect(one.vertical).toBe(0)
    expect(one.horizontal).toBe(0)
    // 떨어진 세로 둘 → 둘 다 수직
    const two: GuideLine[] = [
      { x0: 0.2, y0: 0.2, x1: 0.16, y1: 0.8, kind: 'v' },
      { x0: 0.8, y0: 0.2, x1: 0.86, y1: 0.8, kind: 'v' },
    ]
    const v = solveGuides(two, { width: 3000, height: 2000 })
    expect(v.ok).toBe(true)
    for (const g of two) expect(Math.abs(lean(g, v, 3000, 2000))).toBeLessThan(0.05)
    expect(v.vertical).toBeLessThan(-3)
    // 위아래로 떨어진 가로 둘 → 수평 원근까지
    const hh: GuideLine[] = [
      { x0: 0.1, y0: 0.2, x1: 0.9, y1: 0.26, kind: 'h' },
      { x0: 0.1, y0: 0.8, x1: 0.9, y1: 0.77, kind: 'h' },
    ]
    const h = solveGuides(hh, { width: 3000, height: 2000 })
    for (const g of hh) expect(Math.abs(lean(g, h, 3000, 2000))).toBeLessThan(0.05)
    expect(Math.abs(h.horizontal)).toBeGreaterThan(1)
    // 길이 0 인 선은 세지 않는다
    expect(solveGuides([ROAD[0], { x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5, kind: 'h' }], SIZE).ok).toBe(false)
  })

  it('알려진 값으로 만든 기준선을 되찾는다', () => {
    const W = 3000
    const H = 2000
    const truth = { straighten: -4, vertical: -11, horizontal: 6 }
    // 결과 평면의 반듯한 선을 그림으로 보낸 것
    const inv = (x: number, y: number): { x: number; y: number } => {
      // orientedToPlane 의 거꾸로: 고정점 반복
      let o = { x, y }
      for (let i = 0; i < 60; i++) {
        const q = orientedToPlane(W, H, truth, o)
        o = { x: o.x + (x - q.x) * 0.7, y: o.y + (y - q.y) * 0.7 }
      }
      return o
    }
    const mk = (ax: number, ay: number, bx: number, by: number, kind: 'v' | 'h'): GuideLine => {
      const a = inv(ax, ay)
      const b = inv(bx, by)
      return { x0: a.x, y0: a.y, x1: b.x, y1: b.y, kind }
    }
    const s = solveGuides([mk(0.2, 0.2, 0.2, 0.8, 'v'), mk(0.8, 0.3, 0.8, 0.7, 'v'), mk(0.2, 0.2, 0.8, 0.2, 'h'), mk(0.3, 0.8, 0.7, 0.8, 'h')], { width: W, height: H })
    expect(s.straighten).toBeCloseTo(truth.straighten, 1)
    expect(s.vertical).toBeCloseTo(truth.vertical, 1)
    expect(s.horizontal).toBeCloseTo(truth.horizontal, 1)
  })
})

describe('자동 풀이(합성 그림)', () => {
  const W = 640
  const H = 427
  const CASES = [
    { straighten: 0, vertical: 0, horizontal: 0 },
    { straighten: 3, vertical: 0, horizontal: 0 },
    { straighten: -5, vertical: 10, horizontal: 0 },
    { straighten: 2, vertical: -14, horizontal: 0 },
    { straighten: -2, vertical: 8, horizontal: 6 },
    { straighten: 4, vertical: -6, horizontal: -8 },
  ]
  for (const truth of CASES)
    for (const noise of [0, 12])
      it(`창 격자 ${JSON.stringify(truth)} · 노이즈 ${noise}`, () => {
        const s = estimateUpright(scene(W, H, truth, { noise, seed: 7 }))
        expect(s.ok).toBe(true)
        expect(Math.abs(s.straighten - truth.straighten)).toBeLessThan(0.4)
        expect(Math.abs(s.vertical - truth.vertical)).toBeLessThan(1.5)
        expect(Math.abs(s.horizontal - truth.horizontal)).toBeLessThan(2)
        expect(s.lines.v + s.lines.h).toBeGreaterThanOrEqual(6)
      })

  it('선이 적어도(3 × 2 칸) · 세로 사진에서도 되찾는다', () => {
    const truth = { straighten: -3, vertical: 9, horizontal: 0 }
    const a = estimateUpright(scene(W, H, truth, { cols: 3, rows: 2 }))
    expect(a.ok).toBe(true)
    expect(Math.abs(a.straighten - truth.straighten)).toBeLessThan(0.5)
    expect(Math.abs(a.vertical - truth.vertical)).toBeLessThan(2)
    const b = estimateUpright(scene(H, W, truth, { cols: 5, rows: 8, noise: 8 }))
    expect(b.ok).toBe(true)
    expect(Math.abs(b.straighten - truth.straighten)).toBeLessThan(0.5)
    expect(Math.abs(b.vertical - truth.vertical)).toBeLessThan(2)
  })

  it('입력 꼴(8비트 RGBA · 선형 Float32 RGB · 큰 그림)이 달라도 같은 답', () => {
    const truth = { straighten: 3, vertical: -8, horizontal: 0 }
    const g = scene(W, H, truth)
    const base = estimateUpright(g)
    const rgba = new Uint8ClampedArray(W * H * 4)
    const lin = new Float32Array(W * H * 3)
    for (let i = 0; i < W * H; i++) {
      rgba.set([g.data[i], g.data[i], g.data[i], 255], i * 4)
      const v = (g.data[i] / 255) ** 2
      lin.set([v, v, v], i * 3)
    }
    const a = estimateUpright({ width: W, height: H, data: rgba, channels: 4 })
    const b = estimateUpright({ width: W, height: H, data: lin, channels: 3 })
    const big = estimateUpright(scene(W * 2, H * 2, truth))
    for (const s of [a, b, big]) {
      expect(s.ok).toBe(true)
      expect(Math.abs(s.straighten - base.straighten)).toBeLessThan(0.3)
      expect(Math.abs(s.vertical - base.vertical)).toBeLessThan(1.5)
    }
  })

  it('가로선만 있으면 기울임만 푼다', () => {
    const s = estimateUpright(scene(W, H, { straighten: 4, vertical: 0, horizontal: 0 }, { cols: 0, rows: 6 }))
    expect(s.ok).toBe(true)
    expect(Math.abs(s.straighten - 4)).toBeLessThan(0.4)
    expect(s.vertical).toBe(0)
    expect(s.horizontal).toBe(0)
    expect(s.lines.v).toBe(0)
  })

  it('선이 없는 그림은 실패(few-lines)', () => {
    const flat = estimateUpright(scene(W, H, { straighten: 0 }, { cols: 0, rows: 0 }))
    expect(flat).toMatchObject({ ok: false, reason: 'few-lines', straighten: 0, vertical: 0, horizontal: 0 })
    const noisy = estimateUpright(scene(W, H, { straighten: 0 }, { cols: 0, rows: 0, noise: 25, seed: 3 }))
    expect(noisy.ok).toBe(false)
    // 부드러운 밝기 변화
    const soft = new Float32Array(W * H)
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) soft[y * W + x] = 0.2 + 0.5 * (x / W) * (y / H)
    expect(estimateUpright({ width: W, height: H, data: soft, channels: 1 }).ok).toBe(false)
    expect(estimateUpright({ width: 4, height: 4, data: new Uint8ClampedArray(16), channels: 1 }).ok).toBe(false)
  })

  it('한쪽에만 몰린 선은 실패(one-sided)', () => {
    // 왼쪽 띠에만 건물, 가로선 없음
    const s = estimateUpright(scene(W, H, { straighten: 5, vertical: 12, horizontal: 0 }, { cols: 30, rows: 0, region: { x0: -9, x1: 0.14, y0: -9, y1: 9 } }))
    expect(s.ok).toBe(false)
    expect(s.reason).toBe('one-sided')
    expect(uprightAmount(s, 'auto')).toEqual({ straighten: 0, vertical: 0, horizontal: 0 })
  })

  it('사진 가장자리 선(테두리 · 창틀)은 뺀다', () => {
    const data = new Uint8ClampedArray(W * H).fill(150)
    const B = 5
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x < B || y < B || x >= W - B || y >= H - B) data[y * W + x] = 10
    const img = { width: W, height: H, data, channels: 1 as const }
    expect(detectSegments(img).segments.length).toBe(0)
    expect(estimateUpright(img)).toMatchObject({ ok: false, reason: 'few-lines' })
  })

  it('서로 안 맞는 선뿐이면 실패', () => {
    // 제멋대로 기운 짧은 막대
    const data = new Uint8ClampedArray(W * H).fill(150)
    let a = 11
    const r = (): number => ((a = (a * 1103515245 + 12345) >>> 0) / 4294967296)
    for (let k = 0; k < 40; k++) {
      const cx = 40 + r() * (W - 80)
      const cy = 40 + r() * (H - 80)
      const th = (r() - 0.5) * 0.7 + (k % 2 ? Math.PI / 2 : 0)
      for (let t = -30; t <= 30; t += 0.25)
        for (let n = -2; n <= 2; n += 0.5) {
          const x = Math.round(cx + t * Math.cos(th) - n * Math.sin(th))
          const y = Math.round(cy + t * Math.sin(th) + n * Math.cos(th))
          if (x >= 0 && y >= 0 && x < W && y < H) data[y * W + x] = 40
        }
    }
    const s = estimateUpright({ width: W, height: H, data, channels: 1 })
    expect(s.ok).toBe(false)
  })

  it('무작위 방향 긴 선분: 거의 다 실패하고, 풀려도 크게 걸지 않는다', () => {
    let a = 4242
    const r = (): number => ((a = (a * 1664525 + 1013904223) >>> 0) / 4294967296)
    for (const count of [40, 15]) {
      let ok = 0
      const N = 16
      for (let k = 0; k < N; k++) {
        const data = new Uint8ClampedArray(W * H).fill(80)
        for (let i = 0; i < count; i++) {
          const cx = r() * W
          const cy = r() * H
          const th = r() * Math.PI
          const half = 40 + r() * 120
          for (let t = -half; t <= half; t += 0.25)
            for (let n = -2; n <= 2; n += 0.5) {
              const x = Math.round(cx + t * Math.cos(th) - n * Math.sin(th))
              const y = Math.round(cy + t * Math.sin(th) + n * Math.cos(th))
              if (x >= 0 && y >= 0 && x < W && y < H) data[y * W + x] = 220
            }
        }
        const s = estimateUpright({ width: W, height: H, data, channels: 1 })
        if (!s.ok) continue
        ok++
        const amount = uprightAmount(s, 'auto')
        expect(Math.abs(amount.straighten)).toBeLessThanOrEqual(8)
        expect(Math.max(Math.abs(s.vertical), Math.abs(s.horizontal))).toBeLessThan(UPRIGHT.PERSP_LIMIT * 0.9)
      }
      expect(ok).toBeLessThanOrEqual(N / 4)
    }
  })

  it('긴 변 640 그림에서 0.3초 안', () => {
    const img = scene(W, H, { straighten: -2, vertical: 8, horizontal: 6 }, { cols: 14, rows: 10, noise: 10 })
    estimateUpright(img)
    const times: number[] = []
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now()
      estimateUpright(img)
      times.push(performance.now() - t0)
    }
    times.sort((x, y) => x - y)
    console.log(`estimateUpright 640×427: ${times.map((t) => t.toFixed(0)).join(' · ')} ms`)
    expect(times[2]).toBeLessThan(300)
  })
})
