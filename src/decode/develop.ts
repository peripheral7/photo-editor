// 카메라 원색 → 선형 sRGB. 하이라이트 여유를 살린 채로 넘긴다(순수 계산, DOM 없음)
//
// 입력: LibRaw 를 「원색 그대로(outputColor 0) · 자르지 않기(highlight 1) · 선형 16비트」로 푼 값.
//   화이트밸런스가 걸려 있고, 배율이 가장 큰 채널의 포화가 65535 에 온다 → 채널 c 의 센서 포화 = preMul[c] × 65535.
//   배율이 가장 작은 채널(보통 초록)이 먼저 넘친다. 그 위에도 다른 채널은 아직 살아 있다 — 이것이 여유다.
// 하는 일(화소마다, 찬 정도 = 값 ÷ 그 채널의 포화):
//   0. 검정 받침: LibRaw 를 검정을 덜 빼고 풀었으면(raw.ts) 남긴 받침을 여기서 뺀다 — 센서 노이즈의 음수 쪽이 0 에서 잘리지 않는다.
//   1. 올리기: 넘친 채널은 「적어도 이만큼」이라는 뜻이라, 아직 살아 있는 채널들의 기하 평균까지 올린다(살아 있는 채널이 없으면 가장 밝은 값).
//      → 흰 구름 · 해 둘레는 회색으로 돌아오고(자홍 하이라이트 없음), 하늘 · 살색은 한쪽 색으로 쏠리지 않는다.
//   2. 빼기: 가장 찬 채널이 포화에 다가가고 둘째로 찬 채널도 차오를수록 흰색(가장 밝은 값)으로 섞는다.
//      채널 하나만 넘친 진한 색(빨강 꽃)은 색을 지키고, 넘친 채널이 늘수록 흰색에 가까워진다.
//      두 문턱을 넓게 잡아 색 → 흰색이 한 스톱 가까이에 걸쳐 계단 없이 이어진다.
//   3. 카메라 → sRGB 행렬을 곱해 같은 버퍼에 쓴다. 다 넘친 화소는 (65535, 65535, 65535).
//   4. 행렬 뒤 음수(어두운 곳의 노이즈)는 화소마다 버리면 그 채널의 평균이 올라가 그림자를 열 때 색이 치우치고 검은 점이 남는다.
//      결과 버퍼에 0점(black)을 두어 부호째 담는다 — 엔진이 밉 · 길잡이 · 노이즈 줄이기로 평균한 뒤에만 0 에서 자른다.
//      밝은 곳의 음수는 노이즈가 아니라 색 영역 밖의 진한 색이라 여기서 자른다.

export interface DevelopInput {
  /** 화소마다 colors 개. colors 가 3 이면 이 버퍼에 그대로 덮어쓴다 */
  data: Uint16Array
  colors: number
  /** 채널별 화이트밸런스 배율(가장 큰 값 = 1 로 정규화된 것) */
  preMul: readonly number[]
  /** 카메라 → 선형 sRGB, 3 × colors */
  rgbCam: readonly (readonly number[])[]
  /** 채널별 검정 받침(data 단위) — 먼저 뺀다. 포화 판정은 빼기 전 값으로 한다 */
  pedestal?: readonly number[]
  /** 결과 버퍼의 0점(0..65535). 주면 어두운 곳의 음수를 부호째 담는다: 저장 값 = black + 값 × (65535 − black) / 65535 */
  black?: number
}

export interface DevelopResult {
  /** 선형 sRGB RGB(3) */
  data: Uint16Array
  /** 한 채널이라도 센서 포화에 닿은 화소 비율 */
  clipped: number
  /** 먼저 넘치는 채널의 포화 위에 남은 여유(EV) = log2(1 / min(preMul)) */
  headroomEV: number
  /** 결과 버퍼의 0점(입력의 black 그대로) */
  black: number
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
/** 부호 있는 결과의 0점(raw.ts 가 넘기는 값). 어두운 곳 노이즈의 음수가 이 안에 들어온다 */
export const OUT_BLACK = 4096
/** 가장 밝은 채널이 센서 범위의 이 사이를 넘으면 음수를 남기지 않는다(밝은 곳의 음수는 노이즈가 아니라 색 영역 밖의 진한 색) */
export const NEG_DARK = [0.03, 0.08] as const
const MAX = 65535

/** 검정 받침: 센서 포화의 이 몫만큼 검정을 덜 뺀다(14비트 256 · 12비트 64). 검정 수준이 이보다 낮으면 있는 만큼만 */
export const PEDESTAL_SHARE = 1 / 64

/**
 * 받침으로 남길 양(센서 단위). 0 = 받침 없이(예전 길).
 * LibRaw 가 알려 주는 공통 검정(black)에서만 덜 뺀다 — 검정이 0 으로 오는 형식(채널별 · 무늬 검정만 가진 CR2 · 일부 DNG · RAF)은
 * 덜 뺄 자리가 없어 받침 없이 푼다(그때는 센서 단계의 자르기가 남는다)
 */
export function pedestalFor(black: unknown, maximum: unknown): number {
  const b = Number(black)
  const m = Number(maximum)
  if (!Number.isFinite(b) || !Number.isFinite(m) || b < 1 || m <= b) return 0
  return Math.max(0, Math.min(Math.floor(b), Math.round(m * PEDESTAL_SHARE)))
}

/**
 * 받침이 LibRaw 결과에서 차지하는 값(채널별, 결과 단위): 받침 × 배율 × 65535 ÷ 포화(처리 뒤).
 * 처리 뒤 값이 기대와 다르면 undefined(받침을 믿지 못한다 → 빼지 않는다)
 */
export function pedestalOut(ped: number, preMul: readonly number[], maximumAfter: unknown): number[] | undefined {
  const m = Number(maximumAfter)
  if (!(ped > 0) || !Number.isFinite(m) || m <= ped * 4) return undefined
  return [0, 1, 2, 3].map((c) => {
    const v = preMul[c]
    return (ped * (Number.isFinite(v) && v > 0 ? Math.min(v, 1) : 1) * 65535) / m
  })
}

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

  // 받침: 뺀 뒤 포화가 제자리(preMul × 65535)에 오게 다시 늘린다
  const black = input.black && input.black > 0 ? Math.min(Math.round(input.black), MAX - 1) : 0
  const outK = (MAX - black) / MAX
  const ped = [0, 1, 2, 3].map((c) => {
    const v = input.pedestal?.[c] ?? 0
    return Number.isFinite(v) && v > 0 ? Math.min(v, pre[c] * MAX * 0.5) : 0
  })
  const pk = ped.map((v, c) => (pre[c] * MAX) / (pre[c] * MAX - v))

  if (colors === 1) {
    // 흑백 센서
    const n = data.length
    const out = new Uint16Array(n * 3)
    let clipped = 0
    for (let i = 0, o = 0; i < n; i++, o += 3) {
      if (data[i] >= MAX * CLIP_COUNT) clipped++
      const t = black + (data[i] - ped[0]) * pk[0] * outK
      const v = t <= 0 ? 0 : t >= MAX ? MAX : t + 0.5
      out[o] = v
      out[o + 1] = v
      out[o + 2] = v
    }
    return { data: out, clipped: n ? clipped / n : 0, headroomEV: 0, black }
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
  const p0 = ped[0]
  const p1 = ped[1]
  const p2 = ped[2]
  const p3 = ped[3]
  const k0 = pk[0]
  const k1 = pk[1]
  const k2 = pk[2]
  const k3 = pk[3]
  const darkLo = NEG_DARK[0] * MAX
  const darkK = 1 / ((NEG_DARK[1] - NEG_DARK[0]) * MAX)

  for (let p = 0, i = 0, o = 0; p < pixels; p++, i += colors, o += 3) {
    const d0 = data[i]
    const d1 = data[i + 1]
    const d2 = data[i + 2]
    // 0. 받침 빼기(음수가 될 수 있다)
    let r = (d0 - p0) * k0
    let g = (d1 - p1) * k1
    let b = (d2 - p2) * k2
    // 네 번째 색(청록 · 둘째 초록)은 행렬에만 들어간다
    const x = colors > 3 ? (data[i + 3] - p3) * k3 : 0
    if (d0 >= lo0 || d1 >= lo1 || d2 >= lo2) {
      // 찬 정도는 센서가 준 값(받침 포함)으로 본다
      const fr = d0 * f0
      const fg = d1 * f1
      const fb = d2 * f2
      if (fr >= CLIP_COUNT || fg >= CLIP_COUNT || fb >= CLIP_COUNT) clipped++
      // 1. 올리기: 넘친 채널을 살아 있는 채널들의 평균까지(낮추지는 않는다). 채널 값은 올리기 전 것을 본다
      const kr = smooth((fr - LIFT_START) * liftK)
      const kg = smooth((fg - LIFT_START) * liftK)
      const kb = smooth((fb - LIFT_START) * liftK)
      if (kr > 0 || kg > 0 || kb > 0) {
        // 기하 평균: 초록이 넘친 하늘 · 살색에서 초록이 빨강과 파랑 사이에 온다(산술 평균은 청록 · 노랑으로 쏠린다)
        const lr = Math.log((r > 0 ? r : 0) + 1)
        const lg = Math.log((g > 0 ? g : 0) + 1)
        const lb = Math.log((b > 0 ? b : 0) + 1)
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
    // 4. 음수: 어두운 곳은 부호째 남기고(0점이 있을 때), 밝은 곳은 자른다
    if (black > 0) {
      if (R < 0 || G < 0 || B < 0) {
        const w = 1 - smooth(((R > G ? (R > B ? R : B) : G > B ? G : B) - darkLo) * darkK)
        if (R < 0) R *= w
        if (G < 0) G *= w
        if (B < 0) B *= w
      }
      R = black + R * outK
      G = black + G * outK
      B = black + B * outK
    }
    // Uint16Array 는 범위를 넘으면 접히므로 직접 자른다
    out[o] = R <= 0 ? 0 : R >= MAX ? MAX : R + 0.5
    out[o + 1] = G <= 0 ? 0 : G >= MAX ? MAX : G + 0.5
    out[o + 2] = B <= 0 ? 0 : B >= MAX ? MAX : B + 0.5
  }
  return { data: out, clipped: pixels ? clipped / pixels : 0, headroomEV, black }
}

/** 뜨거운 화소: 여덟 이웃 모두보다 이 배수 넘게 밝고 */
export const HOT_RATIO = 3
/** 그 차가 범위의 이 몫(세 채널 합 기준)을 넘을 때 — 어둡게 찍힌 고감도 사진에서도 걸리게 낮게 */
export const HOT_FLOOR = 0.001

/**
 * 외톨이 밝은 점(센서의 뜨거운 화소)을 어두운 이웃 평균으로 바꾼다. 선형 RGB(3) 버퍼를 그 자리에서 고친다.
 * 디모자이크가 옆 칸 하나로 번진 두 화소 짝(서로만 밝은 이웃)도 같이 고친다. 선 끝 · 세 화소 넘는 점은 그대로.
 * black = 버퍼의 0점. 고친 화소 수를 돌려준다
 */
export function suppressHotPixels(data: Uint16Array, width: number, height: number, black = 0): number {
  if (width < 3 || height < 3 || data.length < width * height * 3) return 0
  const zero = black * 3
  const floor = HOT_FLOOR * (MAX - black) * 3
  const row = width * 3
  const around = [-row - 3, -row, -row + 3, -3, 3, row - 3, row, row + 3]
  const sumAt = (o: number): number => data[o] + data[o + 1] + data[o + 2] - zero
  // 밝은 이웃이 하나뿐이면 그 자리(around 번호), 없으면 -1, 둘 넘으면 -2
  const lone = (o: number, s: number): number => {
    const limit = (s - floor) / HOT_RATIO
    let found = -1
    for (let k = 0; k < 8; k++) {
      if (sumAt(o + around[k]) < limit) continue
      if (found >= 0) return -2
      found = k
    }
    return found
  }
  // 고칠 자리와 뺄 이웃을 먼저 모은다(고치면서 판정이 바뀌지 않게)
  const spots: number[] = []
  const skips: number[] = []
  // 이웃 합은 세 줄만 구해 돌려 쓴다. 밝은 이웃이 둘 넘는 화소(거의 모두)는 여기서 거른다
  const rowSums = (y: number, into: Int32Array<ArrayBuffer>): Int32Array<ArrayBuffer> => {
    for (let x = 0, i = y * row; x < width; x++, i += 3) into[x] = data[i] + data[i + 1] + data[i + 2]
    return into
  }
  let up = rowSums(0, new Int32Array(width))
  let mid = rowSums(1, new Int32Array(width))
  let down = new Int32Array(width)
  for (let y = 1; y < height - 1; y++) {
    rowSums(y + 1, down)
    let o = (y * width + 1) * 3
    for (let x = 1; x < width - 1; x++, o += 3) {
      const s = mid[x] - zero
      if (s <= floor) continue
      const lim = (s - floor) / HOT_RATIO
      let near = 0
      if (mid[x - 1] - zero >= lim) near++
      if (mid[x + 1] - zero >= lim) near++
      if (near < 2 && up[x] - zero >= lim) near++
      if (near < 2 && down[x] - zero >= lim) near++
      if (near >= 2) continue
      // 대부분은 첫 두 이웃에서 끝난다
      const k = lone(o, s)
      if (k === -2) continue
      if (k >= 0) {
        // 짝: 그 이웃도 가장자리가 아니고, 나만 밝은 이웃이어야
        const n = o + around[k]
        const nx = x + ((k === 0 || k === 3 || k === 5) ? -1 : (k === 2 || k === 4 || k === 7) ? 1 : 0)
        const ny = y + (k < 3 ? -1 : k > 4 ? 1 : 0)
        if (nx < 1 || ny < 1 || nx >= width - 1 || ny >= height - 1) continue
        const sn = sumAt(n)
        if (sn <= floor || lone(n, sn) !== 7 - k) continue
      }
      spots.push(o)
      skips.push(k)
    }
    const old = up
    up = mid
    mid = down
    down = old
  }
  for (let i = 0; i < spots.length; i++) {
    const o = spots[i]
    const skip = skips[i]
    const div = skip >= 0 ? 7 : 8
    for (let c = 0; c < 3; c++) {
      let sum = 0
      for (let k = 0; k < 8; k++) if (k !== skip) sum += data[o + around[k] + c]
      data[o + c] = Math.round(sum / div)
    }
  }
  return spots.length
}
