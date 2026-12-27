// 줄이기 필터(Lanczos 3) — 순수 계산. 원본 크기로 그린 결과를 파일 크기로 줄일 때 쓴다
const LOBES = 3

export interface Taps {
  /** 결과 칸마다 첫 원본 칸 */
  start: Int32Array
  /** 결과 칸마다 탭 수 */
  count: Int32Array
  /** 탭 무게(칸마다 size 개씩, 합 1) */
  weight: Float32Array
  size: number
}

const sinc = (x: number): number => {
  if (x === 0) return 1
  const p = Math.PI * x
  return Math.sin(p) / p
}

const kernel = (x: number): number => (Math.abs(x) >= LOBES ? 0 : sinc(x) * sinc(x / LOBES))

/** 원본 [from, from + span) 을 n 칸으로 줄일 때의 탭. limit = 원본 칸 수 */
export function lanczosTaps(from: number, span: number, n: number, limit: number): Taps {
  const ratio = span / n
  const scale = Math.max(1, ratio)
  const reach = LOBES * scale
  const size = Math.ceil(reach * 2) + 2
  const start = new Int32Array(n)
  const count = new Int32Array(n)
  const weight = new Float32Array(n * size)
  for (let i = 0; i < n; i++) {
    const center = from + (i + 0.5) * ratio
    const lo = Math.max(0, Math.floor(center - reach))
    const hi = Math.min(limit - 1, Math.ceil(center + reach))
    let sum = 0
    let k = 0
    for (let s = lo; s <= hi && k < size; s++, k++) {
      const w = kernel((s + 0.5 - center) / scale)
      weight[i * size + k] = w
      sum += w
    }
    if (k === 0 || sum === 0) {
      // 원본 밖: 가장 가까운 칸 하나
      start[i] = Math.min(limit - 1, Math.max(0, Math.floor(center)))
      count[i] = 1
      weight[i * size] = 1
      continue
    }
    start[i] = lo
    count[i] = k
    for (let j = 0; j < k; j++) weight[i * size + j] /= sum
  }
  return { start, count, weight, size }
}

/** 가로로 줄인다: RGBA 8비트 src(w × rows) → Float32 (n × rows) */
export function shrinkRows(src: Uint8ClampedArray, w: number, rows: number, taps: Taps, n: number, out: Float32Array): void {
  const { start, count, weight, size } = taps
  for (let y = 0; y < rows; y++) {
    const row = y * w * 4
    let o = y * n * 4
    for (let x = 0; x < n; x++) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      let p = row + start[x] * 4
      const base = x * size
      for (let k = 0, c = count[x]; k < c; k++, p += 4) {
        const wt = weight[base + k]
        r += src[p] * wt
        g += src[p + 1] * wt
        b += src[p + 2] * wt
        a += src[p + 3] * wt
      }
      out[o++] = r
      out[o++] = g
      out[o++] = b
      out[o++] = a
    }
  }
}

/** 세로로 줄인다: mid(n × rows, 첫 줄 = 원본 rowStart) → 결과 줄 [y0, y1) 을 RGBA 8비트로 */
export function shrinkCols(mid: Float32Array, n: number, rowStart: number, taps: Taps, y0: number, y1: number, out: Uint8ClampedArray): void {
  const { start, count, weight, size } = taps
  const stride = n * 4
  const acc = new Float32Array(stride)
  for (let y = y0; y < y1; y++) {
    acc.fill(0)
    const base = y * size
    for (let k = 0, c = count[y]; k < c; k++) {
      const wt = weight[base + k]
      const row = (start[y] + k - rowStart) * stride
      for (let i = 0; i < stride; i++) acc[i] += mid[row + i] * wt
    }
    // Uint8ClampedArray 가 반올림 · 자르기를 한다
    out.set(acc, (y - y0) * stride)
  }
}
