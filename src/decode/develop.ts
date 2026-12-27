// 카메라 원색 → 선형 sRGB. 하이라이트 여유를 살린 채로 넘긴다(순수 계산, DOM 없음)
//
// 입력: LibRaw 를 「원색 그대로(outputColor 0) · 자르지 않기(highlight 1) · 선형 16비트」로 푼 값.
//   화이트밸런스가 걸려 있고, 배율이 가장 큰 채널의 포화가 65535 에 온다 → 채널 c 의 센서 포화 = preMul[c] × 65535.
//   배율이 가장 작은 채널(보통 초록)이 먼저 넘친다. 그 위에도 다른 채널은 아직 살아 있다 — 이것이 여유다.
// 하는 일(화소마다, 가장 밝은 채널 값 = top):
//   1. 올리기: 넘친 채널은 「적어도 이만큼」이라는 뜻이라 top 까지 올린다 → 흰 구름 · 해 둘레는 정확히 회색으로 돌아온다(자홍 하이라이트 없음).
//   2. 빼기: 넘친 채널이 top 보다 낮게 묶여 색을 알 수 없게 된 만큼 흰색(top, top, top)으로 섞는다.
//      가장 밝은 채널만 넘쳤을 때(진한 빨강 꽃)는 둘째 채널이 제 포화의 절반을 넘기 전까지 색을 지킨다.
//      문턱 폭을 넓게 잡아 색 → 흰색이 계단 없이 이어진다.
//   3. 카메라 → sRGB 행렬을 곱해 같은 버퍼에 쓴다. 다 넘친 화소는 (65535, 65535, 65535).

export interface DevelopInput {
  /** 화소마다 colors 개. colors 가 3 이면 이 버퍼에 그대로 덮어쓴다 */
  data: Uint16Array
  colors: number
  /** 채널별 화이트밸런스 배율(가장 큰 값 = 1 로 정규화된 것) */
  preMul: readonly number[]
  /** 카메라 → 선형 sRGB, 3 × colors */
  rgbCam: readonly (readonly number[])[]
}

export interface DevelopResult {
  /** 선형 sRGB RGB(3) */
  data: Uint16Array
  /** 한 채널이라도 센서 포화에 닿은 화소 비율 */
  clipped: number
  /** 먼저 넘치는 채널의 포화 위에 남은 여유(EV) = log2(1 / min(preMul)) */
  headroomEV: number
}

/** 포화의 이 비율부터 올리기 시작(센서 포화 근처는 무르다) */
export const LIFT_START = 0.9
/** 포화의 이 비율부터 흰색으로 빼기 시작 */
export const FADE_START = 0.8
/** 통계에서 「넘쳤다」고 세는 문턱 */
const CLIP_COUNT = 0.97
/** 넘친 채널이 top 보다 이 비율만큼 낮으면 완전히 흰색으로 */
const FADE_GAP = 0.25
/** 가장 밝은 채널만 넘쳤을 때: 둘째 채널이 제 포화의 이 비율을 넘으면 빼기 시작 */
const SECOND_START = 0.5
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
  const liftK = 1 / (1 - LIFT_START)
  const fadeK = 1 / (1 - FADE_START)
  const gapK = 1 / FADE_GAP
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
      const top = r > g ? (r > b ? r : b) : g > b ? g : b
      // 가장 밝은 채널이 아닌 채널: 올리고, 묶여서 틀어진 만큼 뺀다
      // 가장 밝은 채널: 나머지 가운데 가장 찬 채널이 제 포화에 다가갈수록 뺀다
      let fade = 0
      let w: number
      if (r < top) {
        w = smooth((fr - FADE_START) * fadeK) * smooth(((top - r) / (r + 1)) * gapK)
        if (w > fade) fade = w
        r += (top - r) * smooth((fr - LIFT_START) * liftK)
      } else {
        w = smooth((fr - FADE_START) * fadeK) * smooth(((fg > fb ? fg : fb) - SECOND_START) * secondK)
        if (w > fade) fade = w
      }
      if (g < top) {
        w = smooth((fg - FADE_START) * fadeK) * smooth(((top - g) / (g + 1)) * gapK)
        if (w > fade) fade = w
        g += (top - g) * smooth((fg - LIFT_START) * liftK)
      } else {
        w = smooth((fg - FADE_START) * fadeK) * smooth(((fr > fb ? fr : fb) - SECOND_START) * secondK)
        if (w > fade) fade = w
      }
      if (b < top) {
        w = smooth((fb - FADE_START) * fadeK) * smooth(((top - b) / (b + 1)) * gapK)
        if (w > fade) fade = w
        b += (top - b) * smooth((fb - LIFT_START) * liftK)
      } else {
        w = smooth((fb - FADE_START) * fadeK) * smooth(((fr > fg ? fr : fg) - SECOND_START) * secondK)
        if (w > fade) fade = w
      }
      if (fade > 0) {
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
    // Uint16Array 는 범위를 넘으면 접히므로 직접 자른다
    out[o] = R <= 0 ? 0 : R >= MAX ? MAX : R + 0.5
    out[o + 1] = G <= 0 ? 0 : G >= MAX ? MAX : G + 0.5
    out[o + 2] = B <= 0 ? 0 : B >= MAX ? MAX : B + 0.5
  }
  return { data: out, clipped: pixels ? clipped / pixels : 0, headroomEV }
}
