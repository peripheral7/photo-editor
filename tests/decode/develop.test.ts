import { describe, expect, it } from 'vitest'
import { developCamera, FADE_START } from '../../src/decode/develop'

const ID = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]
// 낮빛 화이트밸런스의 흔한 배율(빨강 2.18 · 초록 1 · 파랑 1.22)을 가장 큰 값으로 나눈 것
const PRE = [1, 0.459, 0.561]
const MAX = 65535
const px = (...v: number[]): Uint16Array => Uint16Array.from(v.map((x) => Math.round(x * MAX)))
const run = (data: Uint16Array, pre = PRE, m = ID): number[] => Array.from(developCamera({ data, colors: 3, preMul: pre, rgbCam: m }).data).map((v) => v / MAX)

describe('developCamera — 하이라이트', () => {
  it('넘치지 않은 화소는 그대로', () => {
    const out = run(px(0.2, 0.3, 0.1, 0.5, 0.3, 0.4))
    expect(out[0]).toBeCloseTo(0.2, 4)
    expect(out[1]).toBeCloseTo(0.3, 4)
    expect(out[2]).toBeCloseTo(0.1, 4)
    expect(out[3]).toBeCloseTo(0.5, 4)
    expect(out[4]).toBeCloseTo(0.3, 4)
  })

  it('포화 문턱 아래(찬 정도 < FADE_START)는 한 값도 바뀌지 않는다', () => {
    const g = PRE[1] * (FADE_START - 0.01)
    const out = run(px(0.9 * FADE_START, g, 0.5 * FADE_START))
    expect(out[0]).toBeCloseTo(0.9 * FADE_START, 4)
    expect(out[1]).toBeCloseTo(g, 4)
  })

  it('회색: 초록만 넘치면 빨강 · 파랑 높이로 올라와 회색(자홍 없음)', () => {
    // 참값 0.7 회색 — 초록은 0.459 에 묶였다
    const out = run(px(0.7, PRE[1], 0.561))
    // 파랑도 넘쳤다(0.561) → 살아 있는 빨강 0.7 로 모인다
    expect(out[0]).toBeCloseTo(0.7, 3)
    expect(out[1]).toBeCloseTo(0.7, 3)
    expect(out[2]).toBeCloseTo(0.7, 3)
  })

  it('회색: 초록이 넘친 뒤에도 밝기에 비례한다', () => {
    const a = run(px(0.5, PRE[1], 0.5))
    const b = run(px(0.55, PRE[1], 0.55))
    expect(a[1]).toBeCloseTo(0.5, 3)
    expect(b[1]).toBeCloseTo(0.55, 3)
    expect(Math.max(...a) - Math.min(...a)).toBeLessThan(0.002)
  })

  it('다 넘친 화소는 65535 흰색', () => {
    const d = developCamera({ data: px(PRE[0], PRE[1], PRE[2]), colors: 3, preMul: PRE, rgbCam: ID })
    expect(Array.from(d.data)).toEqual([MAX, MAX, MAX])
    expect(d.clipped).toBe(1)
  })

  it('가장 밝은 채널만 넘친 진한 색(빨강 꽃)은 하얘지지 않는다', () => {
    const out = run(px(1, 0.08, 0.05))
    expect(out[0]).toBeCloseTo(1, 3)
    expect(out[1]).toBeCloseTo(0.08, 3)
    expect(out[2]).toBeCloseTo(0.05, 3)
  })

  it('살색: 초록이 넘치면 누렇게 뜨지 않고 흰색으로 간다', () => {
    // 참값 빨강이 초록의 1.3배. 초록이 묶인 채 빨강이 0.6 → 흰색(0.6, 0.6, 0.6)
    const out = run(px(0.6, PRE[1], 0.37))
    expect(out[0]).toBeCloseTo(0.6, 3)
    expect(out[1]).toBeCloseTo(0.6, 2)
    expect(out[2]).toBeCloseTo(0.6, 2)
  })

  it('색 → 흰색이 계단 없이 이어진다', () => {
    // 주황(빨강 1 : 초록 0.5 : 파랑 0.15)을 조금씩 밝혀 간다
    const cam = (k: number): number[] => [Math.min(k, PRE[0]), Math.min(k * 0.5, PRE[1]), Math.min(k * 0.15, PRE[2])]
    let prev = run(px(...cam(0.3)))
    let maxStep = 0
    for (let k = 0.3; k <= 3; k *= 1.01) {
      const out = run(px(...cam(k)))
      for (let c = 0; c < 3; c++) maxStep = Math.max(maxStep, Math.abs(out[c] - prev[c]))
      // 초록(밝기의 대부분)은 줄지 않는다
      expect(out[1]).toBeGreaterThanOrEqual(prev[1] - 1e-4)
      prev = out
    }
    // 1% 씩 밝힐 때 한 걸음이 6% 를 넘지 않는다(주황 → 흰색이 0.3 EV 에 걸쳐 넘어간다 — 딱 끊기면 한 걸음이 80% 쯤)
    expect(maxStep).toBeLessThan(0.06)
  })

  it('여유(EV) = log2(1 / 가장 작은 배율)', () => {
    const d = developCamera({ data: px(0.1, 0.1, 0.1), colors: 3, preMul: PRE, rgbCam: ID })
    expect(d.headroomEV).toBeCloseTo(Math.log2(1 / 0.459), 4)
    expect(d.clipped).toBe(0)
  })
})

describe('developCamera — 행렬 · 색 수', () => {
  it('행렬을 곱하고 음수 · 넘침을 자른다(접히지 않는다)', () => {
    const m = [
      [1.6, -0.4, -0.2],
      [-0.2, 1.6, -0.4],
      [0, -0.4, 1.4],
    ]
    const out = run(px(0.2, 0.2, 0.2, 0.3, 0.02, 0.02, 0.02, 0.3, 0.02), [1, 1, 1], m)
    // 회색은 회색
    expect(out[0]).toBeCloseTo(0.2, 3)
    expect(out[1]).toBeCloseTo(0.2, 3)
    expect(out[2]).toBeCloseTo(0.2, 3)
    // 진한 빨강: 초록 · 파랑이 음수 → 0
    expect(out[3]).toBeCloseTo(0.3 * 1.6 - 0.02 * 0.6, 3)
    expect(out[4]).toBe(0)
    // 진한 초록: 파랑 음수 → 0
    expect(out[8]).toBe(0)
    const hot = run(px(0.9, 0.1, 0.1), [1, 1, 1], m)
    expect(hot[0]).toBe(1)
  })

  it('행렬이 비어 있으면 그대로 넘긴다', () => {
    const out = run(px(0.2, 0.3, 0.1), [1, 1, 1], [])
    expect(out[0]).toBeCloseTo(0.2, 4)
    expect(out[1]).toBeCloseTo(0.3, 4)
  })

  it('같은 버퍼에 덮어쓴다(복사 없음)', () => {
    const data = px(0.2, 0.3, 0.1)
    expect(developCamera({ data, colors: 3, preMul: PRE, rgbCam: ID }).data).toBe(data)
  })

  it('흑백 센서(1색)는 세 채널로 펼친다', () => {
    const d = developCamera({ data: px(0.25, 0.5), colors: 1, preMul: [1], rgbCam: [] })
    expect(d.data.length).toBe(6)
    expect(d.data[0]).toBe(d.data[2])
    expect(d.data[3] / MAX).toBeCloseTo(0.5, 4)
  })

  it('4색 센서는 3×4 행렬로', () => {
    const d = developCamera({ data: px(0.2, 0.2, 0.2, 0.2), colors: 4, preMul: [1, 1, 1, 1], rgbCam: [[0.5, 0, 0, 0.5], [0, 1, 0, 0], [0, 0, 1, 0]] })
    expect(d.data.length).toBe(3)
    expect(d.data[0] / MAX).toBeCloseTo(0.2, 3)
  })
})
