// 카메라 원색 → 선형 sRGB. 하이라이트 여유를 살린 채로 넘긴다(순수 계산, DOM 없음)
//
// 입력: LibRaw 를 「원색 그대로(outputColor 0) · 자르지 않기(highlight 1) · 선형 16비트」로 푼 값.
//   화이트밸런스가 걸려 있고, 배율이 가장 큰 채널의 포화가 65535 에 온다 → 채널 c 의 센서 포화 = preMul[c] × 65535.
//   배율이 가장 작은 채널(보통 초록)이 먼저 넘친다. 그 위에도 다른 채널은 아직 살아 있다 — 이것이 여유다.
// 하는 일(화소마다, 찬 정도 = 값 ÷ 그 채널의 포화):
//   1. 올리기: 넘친 채널은 「적어도 이만큼」이라는 뜻이라, 아직 살아 있는 채널들의 기하 평균까지 올린다(살아 있는 채널이 없으면 가장 밝은 값).
//      → 흰 구름 · 해 둘레는 회색으로 돌아오고(자홍 하이라이트 없음), 하늘 · 살색은 한쪽 색으로 쏠리지 않는다.
//   2. 빼기: 가장 찬 채널이 포화에 다가가고 둘째로 찬 채널도 차오를수록 흰색(가장 밝은 값)으로 섞는다.
//      채널 하나만 넘친 진한 색(빨강 꽃)은 색을 지키고, 넘친 채널이 늘수록 흰색에 가까워진다.
//      두 문턱을 넓게 잡아 색 → 흰색이 한 스톱 가까이에 걸쳐 계단 없이 이어진다.
//   3. 카메라 → sRGB 행렬을 곱해 같은 버퍼에 쓴다. 다 넘친 화소는 (65535, 65535, 65535).
//   4. 행렬 뒤 음수(어두운 곳의 노이즈)는 그냥 버리면 그 채널의 평균이 올라가 그림자를 열 때 색이 치우친다.
//      버린 만큼을 오른쪽 · 아래 이웃에서 빼 평균 색을 지킨다(어두운 곳만, 받는 화소 밝기의 일정 몫까지).
import { LUMA_B, LUMA_G, LUMA_R } from '../core/color'

export interface DevelopInput {
  /** 화소마다 colors 개. colors 가 3 이면 이 버퍼에 그대로 덮어쓴다 */
  data: Uint16Array
  colors: number
  /** 채널별 화이트밸런스 배율(가장 큰 값 = 1 로 정규화된 것) */
  preMul: readonly number[]
  /** 카메라 → 선형 sRGB, 3 × colors */
  rgbCam: readonly (readonly number[])[]
  /** 그림 너비(화소). 주면 음수를 아래 줄 이웃에서도 갚는다 */
  width?: number
}

export interface DevelopResult {
  /** 선형 sRGB RGB(3) */
  data: Uint16Array
  /** 한 채널이라도 센서 포화에 닿은 화소 비율 */
  clipped: number
  /** 먼저 넘치는 채널의 포화 위에 남은 여유(EV) = log2(1 / min(preMul)) */
  headroomEV: number
}

/** 찬 정도가 이 사이면 「넘쳤다」로 넘어간다(센서 포화 근처는 무르다) */
export const LIFT_START = 0.9
export const LIFT_FULL = 0.97
/** 가장 찬 채널이 포화의 이 비율부터 흰색으로 빼기 시작 */
export const FADE_START = 0.6
/** 둘째로 찬 채널이 제 포화의 이 비율을 넘으면 빼기 시작(그 아래면 채널 하나만 넘친 진한 색) */
export const SECOND_START = 0.5
/** 통계에서 「넘쳤다」고 세는 문턱 */
const CLIP_COUNT = 0.97
/** 살아 있는 채널이 거의 없을 때 가장 밝은 값으로 기우는 몫 */
const LIFT_TOP_BIAS = 0.05
/** 음수 갚기: 오른쪽 · 아래 이웃이 나눠 맡는 몫(합 1) */
const NEG_RIGHT = 0.5
const NEG_DOWN = 0.5
/** 받는 화소는 제 밝기의 이 비율까지만 내준다 */
export const NEG_CAP = 1
/** 가장 밝은 채널이 센서 범위의 이 사이를 넘으면 갚지 않는다(밝은 곳의 음수는 노이즈가 아니라 색 영역 밖의 진한 색) */
export const NEG_DARK = [0.03, 0.08] as const
const MAX = 65535

const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t))

/** rgbCam 줄 합을 1 로(회색이 회색으로) */
function normalizedMatrix(m: readonly (readonly number[])[], colors: number): number[][] {
  return [0, 1, 2].map((r) => {
    const row = Array.from({ length: colors }, (_, c) => m[r]?.[c] ?? 0)
    const sum = row.reduce((a, b) => a + b, 0)
    return Math.abs(sum) > 1e-6 ? row.map((v) => v / sum) : row.map((_, c) => (c === r ? 1 : 0))
  })
}

const validMatrix = (m: readonly (readonly number[])[]): boolean => {
  let any = false
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) if (Number.isFinite(m[r]?.[c]) && Math.abs(m[r][c]) > 1e-6) any = true
  return any
}

export function developCamera(input: DevelopInput): DevelopResult {
  const { data, colors } = input
  const pre = [0, 1, 2, 3].map((c) => {
    const v = input.preMul[c]
    return Number.isFinite(v) && v > 0 ? Math.min(v, 1) : 1
  })
  const used = pre.slice(0, Math.min(colors, 3))
  const headroomEV = Math.log2(1 / Math.min(...used))

  if (colors === 1) {
    // 흑백 센서
    const n = data.length
    const out = new Uint16Array(n * 3)
    let clipped = 0
    for (let i = 0, o = 0; i < n; i++, o += 3) {
      const v = data[i]
      if (v >= MAX * CLIP_COUNT) clipped++
      out[o] = v
      out[o + 1] = v
      out[o + 2] = v
    }
    return { data: out, clipped: n ? clipped / n : 0, headroomEV: 0 }
  }

  const m = validMatrix(input.rgbCam) ? normalizedMatrix(input.rgbCam, colors) : normalizedMatrix([[1], [0, 1], [0, 0, 1]], colors)
  const pixels = Math.floor(data.length / colors)
  const out = colors === 3 ? data : new Uint16Array(pixels * 3)

  // 채널별 포화의 역수(찬 정도 = 값 × 역수)
  const f0 = 1 / (pre[0] * MAX)
  const f1 = 1 / (pre[1] * MAX)
  const f2 = 1 / (pre[2] * MAX)
  const lo0 = pre[0] * MAX * FADE_START
  const lo1 = pre[1] * MAX * FADE_START
  const lo2 = pre[2] * MAX * FADE_START
  const liftK = 1 / (LIFT_FULL - LIFT_START)
  const fadeK = 1 / (1 - FADE_START)
  const secondK = 1 / (1 - SECOND_START)
  const m00 = m[0][0]
  const m01 = m[0][1]
  const m02 = m[0][2]
  const m03 = m[0][3] ?? 0
  const m10 = m[1][0]
  const m11 = m[1][1]
  const m12 = m[1][2]
  const m13 = m[1][3] ?? 0
  const m20 = m[2][0]
  const m21 = m[2][1]
  const m22 = m[2][2]
  const m23 = m[2][3] ?? 0
  let clipped = 0

  // 음수 갚기: 왼쪽에서 넘어온 몫(cr cg cb)과 윗줄에서 내려온 몫(down)
  const rowW = input.width && input.width > 0 && pixels % input.width === 0 ? input.width : 0
  const down = rowW ? new Float32Array(rowW * 3) : null
  const shareR = down ? NEG_RIGHT : NEG_RIGHT + NEG_DOWN
  const darkLo = NEG_DARK[0] * MAX
  const darkK = 1 / ((NEG_DARK[1] - NEG_DARK[0]) * MAX)
  let cr = 0
  let cg = 0
  let cb = 0
  let col = 0
  let dk = 0

  for (let p = 0, i = 0, o = 0; p < pixels; p++, i += colors, o += 3) {
    let r = data[i]
    let g = data[i + 1]
    let b = data[i + 2]
    // 네 번째 색(청록 · 둘째 초록)은 행렬에만 들어간다
    const x = colors > 3 ? data[i + 3] : 0
    if (r >= lo0 || g >= lo1 || b >= lo2) {
      const fr = r * f0
      const fg = g * f1
      const fb = b * f2
      if (fr >= CLIP_COUNT || fg >= CLIP_COUNT || fb >= CLIP_COUNT) clipped++
      // 1. 올리기: 넘친 채널을 살아 있는 채널들의 평균까지(낮추지는 않는다). 채널 값은 올리기 전 것을 본다
      const kr = smooth((fr - LIFT_START) * liftK)
      const kg = smooth((fg - LIFT_START) * liftK)
      const kb = smooth((fb - LIFT_START) * liftK)
      if (kr > 0 || kg > 0 || kb > 0) {
        // 기하 평균: 초록이 넘친 하늘 · 살색에서 초록이 빨강과 파랑 사이에 온다(산술 평균은 청록 · 노랑으로 쏠린다)
        const lr = Math.log(r + 1)
        const lg = Math.log(g + 1)
        const lb = Math.log(b + 1)
        const top = (lr > lg ? (lr > lb ? lr : lb) : lg > lb ? lg : lb) * LIFT_TOP_BIAS
        const ur = 1 - kr
        const ug = 1 - kg
        const ub = 1 - kb
        if (kr > 0) {
          const v = Math.exp((lg * ug + lb * ub + top) / (ug + ub + LIFT_TOP_BIAS)) - 1
          if (v > r) r += (v - r) * kr
        }
        if (kg > 0) {
          const v = Math.exp((lr * ur + lb * ub + top) / (ur + ub + LIFT_TOP_BIAS)) - 1
          if (v > g) g += (v - g) * kg
        }
        if (kb > 0) {
          const v = Math.exp((lr * ur + lg * ug + top) / (ur + ug + LIFT_TOP_BIAS)) - 1
          if (v > b) b += (v - b) * kb
        }
      }
      // 2. 빼기: 가장 찬 채널 × 둘째로 찬 채널
      const hi = fr > fg ? (fr > fb ? fr : fb) : fg > fb ? fg : fb
      const lo = fr < fg ? (fr < fb ? fr : fb) : fg < fb ? fg : fb
      const fade = smooth((hi - FADE_START) * fadeK) * smooth((fr + fg + fb - hi - lo - SECOND_START) * secondK)
      if (fade > 0) {
        const top = r > g ? (r > b ? r : b) : g > b ? g : b
        r += (top - r) * fade
        g += (top - g) * fade
        b += (top - b) * fade
      }
    }
    let R: number
    let G: number
    let B: number
    if (colors > 3) {
      R = m00 * r + m01 * g + m02 * b + m03 * x
      G = m10 * r + m11 * g + m12 * b + m13 * x
      B = m20 * r + m21 * g + m22 * b + m23 * x
    } else {
      R = m00 * r + m01 * g + m02 * b
      G = m10 * r + m11 * g + m12 * b
      B = m20 * r + m21 * g + m22 * b
    }
    // 4. 음수 갚기(넘어온 몫이 없고 음수도 없으면 건너뛴다)
    let ir = cr
    let ig = cg
    let ib = cb
    if (down) {
      ir += down[dk]
      ig += down[dk + 1]
      ib += down[dk + 2]
    }
    if (R < 0 || G < 0 || B < 0 || ir + ig + ib < 0) {
      const Y = LUMA_R * R + LUMA_G * G + LUMA_B * B
      const cap = Y > 0 ? -NEG_CAP * Y : 0
      R += ir < cap ? cap : ir
      G += ig < cap ? cap : ig
      B += ib < cap ? cap : ib
      // 어두운 곳만 넘긴다
      const w = 1 - smooth(((R > G ? (R > B ? R : B) : G > B ? G : B) - darkLo) * darkK)
      cr = R < 0 ? R * w : 0
      cg = G < 0 ? G * w : 0
      cb = B < 0 ? B * w : 0
      if (down) {
        down[dk] = cr * NEG_DOWN
        down[dk + 1] = cg * NEG_DOWN
        down[dk + 2] = cb * NEG_DOWN
      }
      cr *= shareR
      cg *= shareR
      cb *= shareR
    }
    if (rowW) {
      dk += 3
      if (++col === rowW) {
        col = 0
        dk = 0
        cr = cg = cb = 0
      }
    }
    // Uint16Array 는 범위를 넘으면 접히므로 직접 자른다
    out[o] = R <= 0 ? 0 : R >= MAX ? MAX : R + 0.5
    out[o + 1] = G <= 0 ? 0 : G >= MAX ? MAX : G + 0.5
    out[o + 2] = B <= 0 ? 0 : B >= MAX ? MAX : B + 0.5
  }
  return { data: out, clipped: pixels ? clipped / pixels : 0, headroomEV }
}
