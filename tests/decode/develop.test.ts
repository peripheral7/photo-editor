import { describe, expect, it } from 'vitest'
import { developCamera, FADE_START, NEG_DARK, OUT_BLACK, pedestalFor, pedestalOut, suppressHotPixels } from '../../src/decode/develop'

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
    // 둘째 화소는 세 채널 모두 제 포화의 FADE_START 아래
    const out = run(px(0.2, 0.3, 0.1, 0.5, 0.25, 0.3))
    expect(out[0]).toBeCloseTo(0.2, 4)
    expect(out[1]).toBeCloseTo(0.3, 4)
    expect(out[2]).toBeCloseTo(0.1, 4)
    expect(out[3]).toBeCloseTo(0.5, 4)
    expect(out[4]).toBeCloseTo(0.25, 4)
    expect(out[5]).toBeCloseTo(0.3, 4)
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

  it('살색: 초록이 넘쳐도 누렇게도 자홍으로도 뜨지 않고, 더 밝아지면 흰색으로 간다', () => {
    // 참값 (0.6, 0.46, 0.37) — 초록이 막 넘쳤다. 초록은 빨강과 파랑 사이에 남고, 색은 조금 옅어진다
    const out = run(px(0.6, PRE[1], 0.37))
    expect(out[0]).toBeCloseTo(0.6, 3)
    expect(out[1]).toBeGreaterThan(out[2] + 0.03)
    expect(out[1]).toBeLessThan(out[0] - 0.03)
    expect(out[1]).toBeGreaterThanOrEqual(PRE[1])
    expect(out[2]).toBeGreaterThanOrEqual(0.37 - 1e-4)
    // 초록 위치(빨강 ↔ 파랑 사이 비율)가 참값 근처: 누렇게(1 쪽) · 자홍으로(0 쪽) 쏠리지 않는다
    const pos = (v: number[]): number => (v[1] - v[2]) / (v[0] - v[2])
    expect(pos(out)).toBeGreaterThan(0.25)
    expect(pos(out)).toBeLessThan(0.65)
    // 같은 색을 1.4배 밝히면(초록 · 파랑이 넘친다) 흰색
    const hot = run(px(0.84, PRE[1], 0.518))
    expect(Math.max(...hot) - Math.min(...hot)).toBeLessThan(0.03)
    expect(hot[0]).toBeCloseTo(0.84, 2)
  })

  it('하늘색: 초록이 넘쳐도 청록으로 쏠리지 않는다', () => {
    // 파랑 배율이 가장 큰 화이트밸런스(텅스텐) — 하늘색(0.35 : 0.6 : 1)은 초록이 먼저 넘친다
    const pre = [0.64, 0.47, 1]
    // 참값 (0.315, 0.54, 0.9): 초록이 0.47 에 묶였다
    const out = run(px(0.315, pre[1], 0.9), pre)
    expect(out[2]).toBeGreaterThan(out[1])
    expect(out[1]).toBeGreaterThan(out[0])
    // 초록 위치(빨강 ↔ 파랑 사이 비율)가 참값 0.385 근처 — 파랑 높이(1)로 올라가면 청록
    const pos = (out[1] - out[0]) / (out[2] - out[0])
    expect(pos).toBeGreaterThan(0.25)
    expect(pos).toBeLessThan(0.5)
  })

  it('넘친 채널이 늘수록 흰색에 가까워진다', () => {
    const sat = (v: number[]): number => (Math.max(...v) - Math.min(...v)) / Math.max(...v)
    // 진한 주황(1 : 0.3 : 0.08)을 밝혀 간다: 아무것도 안 넘침 → 빨강만 넘침 → 빨강 · 초록 넘침
    const cam = (k: number): number[] => [Math.min(k, PRE[0]), Math.min(k * 0.3, PRE[1]), Math.min(k * 0.08, PRE[2])]
    const none = sat(run(px(...cam(0.5))))
    const one = sat(run(px(...cam(1.02))))
    const two = sat(run(px(...cam(1.6))))
    expect(none).toBeCloseTo(0.92, 2)
    expect(one).toBeGreaterThan(0.5)
    expect(one).toBeLessThan(none)
    expect(two).toBeLessThan(0.05)
    // 흰색으로 가는 길이 넓다: 채도가 처음의 90% 에서 10% 로 떨어지는 데 0.5 스톱 넘게 걸린다
    let k90 = 0
    let k10 = 0
    for (let k = 0.3; k <= 3; k *= 1.01) {
      const v = sat(run(px(...cam(k))))
      if (!k90 && v < none * 0.9) k90 = k
      if (!k10 && v < none * 0.1) k10 = k
    }
    expect(Math.log2(k10 / k90)).toBeGreaterThan(0.5)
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
    // 1% 씩 밝힐 때 한 걸음이 4% 를 넘지 않는다(주황 → 흰색이 넓게 넘어간다 — 딱 끊기면 한 걸음이 80% 쯤)
    expect(maxStep).toBeLessThan(0.04)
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

  it('어두운 곳의 음수는 부호째 남는다: 0점을 빼고 평균하면 자르지 않은 평균과 같다', () => {
    const m = [
      [1.6, -0.45, -0.15],
      [-0.2, 1.6, -0.4],
      [0, -0.4, 1.4],
    ]
    // 어둡고 푸르스름한 면 + 노이즈: 빨강이 자주 음수가 된다
    const W = 96
    const H = 64
    const make = (): Uint16Array => {
      const d = new Uint16Array(W * H * 3)
      let seed = 12345
      const rnd = (): number => {
        seed = (seed * 1664525 + 1013904223) >>> 0
        return seed / 4294967296
      }
      const gauss = (): number => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd())
      for (let i = 0; i < W * H; i++) {
        d[i * 3] = Math.max(0, Math.round(150 + 70 * gauss()))
        d[i * 3 + 1] = Math.max(0, Math.round(260 + 70 * gauss()))
        d[i * 3 + 2] = Math.max(0, Math.round(330 + 70 * gauss()))
      }
      return d
    }
    const src = make()
    // 참값: 자르지 않은 평균
    const truth = [0, 0, 0]
    let negR = 0
    for (let i = 0; i < W * H; i++) {
      for (let c = 0; c < 3; c++) truth[c] += m[c][0] * src[i * 3] + m[c][1] * src[i * 3 + 1] + m[c][2] * src[i * 3 + 2]
      if (m[0][0] * src[i * 3] + m[0][1] * src[i * 3 + 1] + m[0][2] * src[i * 3 + 2] < 0) negR++
    }
    expect(negR / (W * H)).toBeGreaterThan(0.1)
    const clipOnly = [0, 0, 0]
    for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) clipOnly[c] += Math.max(0, m[c][0] * src[i * 3] + m[c][1] * src[i * 3 + 1] + m[c][2] * src[i * 3 + 2])
    const dev = developCamera({ data: make(), colors: 3, preMul: [1, 1, 1], rgbCam: m, black: OUT_BLACK })
    expect(dev.black).toBe(OUT_BLACK)
    // 저장 값 → 선형 값(엔진이 읽는 식)
    const out = [0, 0, 0]
    let below = 0
    for (let i = 0; i < dev.data.length; i += 3)
      for (let c = 0; c < 3; c++) {
        out[c] += ((dev.data[i + c] - OUT_BLACK) / (MAX - OUT_BLACK)) * MAX
        if (dev.data[i + c] < OUT_BLACK) below++
      }
    expect(below).toBeGreaterThan(W * H * 0.1)
    const bias = (v: number[]): number => v[0] / v[1] / (truth[0] / truth[1]) - 1
    // 그냥 자르면 빨강이 뜬다. 부호째 담으면 치우침이 없다(반올림만 남는다)
    expect(bias(clipOnly)).toBeGreaterThan(0.03)
    expect(Math.abs(bias(out))).toBeLessThan(0.002)
    for (let c = 0; c < 3; c++) expect(out[c] / truth[c]).toBeCloseTo(1, 2)
    // 0점이 없으면(예전 길) 화소마다 자른다
    const flat = developCamera({ data: make(), colors: 3, preMul: [1, 1, 1], rgbCam: m })
    expect(flat.black).toBe(0)
    const f = [0, 0, 0]
    for (let i = 0; i < flat.data.length; i += 3) for (let c = 0; c < 3; c++) f[c] += flat.data[i + c]
    expect(bias(f)).toBeCloseTo(bias(clipOnly), 2)
  })

  it('밝은 곳의 음수(색 영역 밖 진한 색)는 0점이 있어도 자른다', () => {
    const m = [
      [1.6, -0.4, -0.2],
      [-0.2, 1.6, -0.4],
      [0, -0.4, 1.4],
    ]
    const lin = (d: Uint16Array): number[] => Array.from(d).map((v) => (v - OUT_BLACK) / (MAX - OUT_BLACK))
    // 진한 파랑(빨강 · 초록 음수) 옆의 회색
    const blue = NEG_DARK[1] * 4
    const d = px(0.02, 0.05, blue, 0.2, 0.2, 0.2)
    const out = lin(developCamera({ data: d, colors: 3, preMul: [1, 1, 1], rgbCam: m, black: OUT_BLACK }).data)
    expect(out[0]).toBeCloseTo(0, 4)
    expect(out[1]).toBeCloseTo(0, 4)
    expect(out[2]).toBeCloseTo(-0.4 * 0.05 + 1.4 * blue, 3)
    expect(out[3]).toBeCloseTo(0.2, 3)
    expect(out[4]).toBeCloseTo(0.2, 3)
    // 같은 색이 어두우면(노이즈 크기) 음수가 남는다
    const dark = px(0.0005, 0.00125, blue / 40)
    const low = lin(developCamera({ data: dark, colors: 3, preMul: [1, 1, 1], rgbCam: m, black: OUT_BLACK }).data)
    expect(low[0]).toBeLessThan(-0.0005)
    expect(low[0]).toBeCloseTo(1.6 * 0.0005 - 0.4 * 0.00125 - (0.2 * blue) / 40, 4)
  })

  it('검정 받침: 뺀 뒤 포화가 제자리에 오고, 받침 아래 값은 음수로 남는다', () => {
    // 센서 단위 받침 256 · 포화 16127(= 처리 뒤) → 결과 단위 받침 = 256 × 배율 × 65535 ÷ 16127
    const PED = 256
    const MAXA = 16127
    const ped = PRE.map((v) => (PED * v * MAX) / MAXA)
    const lin = (d: Uint16Array): number[] => Array.from(d).map((v) => ((v - OUT_BLACK) / (MAX - OUT_BLACK)) * MAX)
    // 센서 값(검정 뺀 뒤) s → LibRaw 결과 = (s + PED) × 배율 × 65535 ÷ MAXA
    const sensor = (s: number[]): Uint16Array => Uint16Array.from(s.map((v, c) => Math.round(((v + PED) * PRE[c] * MAX) / MAXA)))
    const k = MAX / (MAXA - PED)
    // 중간 값: 받침 없이 푼 값(s × 배율 × 65535 ÷ (MAXA − PED))과 같다
    const mid = lin(developCamera({ data: sensor([1000, 1000, 1000]), colors: 3, preMul: PRE, rgbCam: ID, pedestal: ped, black: OUT_BLACK }).data)
    for (let c = 0; c < 3; c++) expect(mid[c]).toBeCloseTo(1000 * PRE[c] * k, -1)
    // 검정 아래(노이즈): 음수
    const neg = lin(developCamera({ data: sensor([-100, -50, 0]), colors: 3, preMul: PRE, rgbCam: ID, pedestal: ped, black: OUT_BLACK }).data)
    expect(neg[0]).toBeCloseTo(-100 * PRE[0] * k, -1)
    expect(neg[1]).toBeCloseTo(-50 * PRE[1] * k, -1)
    expect(Math.abs(neg[2])).toBeLessThan(3)
    // 포화: 받침을 빼도 다 넘친 화소는 65535 흰색
    const top = developCamera({ data: px(PRE[0], PRE[1], PRE[2]), colors: 3, preMul: PRE, rgbCam: ID, pedestal: ped, black: OUT_BLACK }).data
    expect(Array.from(top)).toEqual([MAX, MAX, MAX])
    // 받침이 없으면 값이 그대로(0점만 옮긴다)
    const plain = lin(developCamera({ data: px(0.1, 0.05, 0.05), colors: 3, preMul: PRE, rgbCam: ID, black: OUT_BLACK }).data)
    expect(plain[0] / MAX).toBeCloseTo(0.1, 3)
    expect(plain[1] / MAX).toBeCloseTo(0.05, 3)
  })

  it('받침 양: 공통 검정에서만 덜 빼고, 검정이 0 인 형식은 받침 없이', () => {
    // D5600: 검정 600 · 포화 16383 → 256
    expect(pedestalFor(600, 16383)).toBe(256)
    // 12비트: 포화의 1/64
    expect(pedestalFor(200, 4095)).toBe(64)
    // 검정이 받침보다 낮으면 있는 만큼만
    expect(pedestalFor(64, 16383)).toBe(64)
    // 검정이 0(채널별 · 무늬 검정만 있는 형식) · 값이 없음 → 받침 없이
    expect(pedestalFor(0, 16383)).toBe(0)
    expect(pedestalFor(undefined, 16383)).toBe(0)
    expect(pedestalFor(600, undefined)).toBe(0)
    expect(pedestalFor(600, 500)).toBe(0)
    // 결과 단위: 받침 × 배율 × 65535 ÷ 포화(처리 뒤). 실측(2.NEF, 받침 160): [657.69, 320.70, 449.74]
    const out = pedestalOut(160, [1, 0.4876, 0.6838, 0.4876], 15943)
    expect(out?.[0]).toBeCloseTo(657.69, 1)
    expect(out?.[1]).toBeCloseTo(320.7, 0)
    expect(out?.[2]).toBeCloseTo(449.74, 0)
    // 처리 뒤 포화를 모르면 빼지 않는다
    expect(pedestalOut(160, [1, 1, 1], undefined)).toBeUndefined()
    expect(pedestalOut(160, [1, 1, 1], 300)).toBeUndefined()
    expect(pedestalOut(0, [1, 1, 1], 15943)).toBeUndefined()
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
  it('뜨거운 화소: 외톨이 밝은 점 · 두 화소 짝만 이웃 평균으로, 선 · 세 화소 점은 그대로', () => {
    const W = 16
    const H = 12
    const black = 4096
    const make = (): Uint16Array => {
      const d = new Uint16Array(W * H * 3)
      for (let i = 0; i < W * H; i++) d.set([black + 300 + (i % 7) * 20, black + 320 + (i % 5) * 20, black + 280 + (i % 3) * 20], i * 3)
      return d
    }
    const at = (x: number, y: number): number => (y * W + x) * 3
    const d = make()
    // 외톨이 점
    d.set([black + 9000, black + 30000, black + 8000], at(5, 5))
    // 가로 한 줄
    for (let x = 2; x < 14; x++) d.set([black + 20000, black + 20000, black + 20000], at(x, 9))
    // 두 화소 점
    d.set([black + 20000, black + 20000, black + 20000], at(10, 3))
    d.set([black + 20000, black + 20000, black + 20000], at(11, 3))
    // 세 화소 점(ㄱ 자)
    for (const [x, y] of [[2, 2], [3, 2], [3, 3]]) d.set([black + 20000, black + 20000, black + 20000], at(x, y))
    const keep = d.slice()
    // 외톨이 하나 + 두 화소 짝
    expect(suppressHotPixels(d, W, H, black)).toBe(3)
    expect(d[at(5, 5) + 1]).toBeLessThan(black + 600)
    expect(d[at(10, 3)]).toBeLessThan(black + 600)
    expect(d[at(11, 3)]).toBeLessThan(black + 600)
    const fixed = new Set([5 * W + 5, 3 * W + 10, 3 * W + 11])
    for (let i = 0; i < d.length; i++) if (!fixed.has(Math.floor(i / 3))) expect(d[i]).toBe(keep[i])
    // 고른 노이즈는 그대로
    const flat = make()
    expect(suppressHotPixels(flat, W, H, black)).toBe(0)
  })
})
