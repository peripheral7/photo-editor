// 넓이 평균 줄이기(순수 계산). 선형값에는 그대로 맞고, 감마값에도 미리보기 수준으로 충분하다

export interface Fit {
  width: number
  height: number
  /** 줄여야 하는가 */
  shrink: boolean
}

/** 긴 변을 maxEdge 에 맞춘 크기. maxEdge 0 = 그대로 */
export function fitEdge(width: number, height: number, maxEdge: number): Fit {
  const long = Math.max(width, height)
  if (!maxEdge || maxEdge <= 0 || long <= maxEdge) return { width, height, shrink: false }
  const k = maxEdge / long
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)), shrink: true }
}

type Pixels = Uint16Array | Uint8Array | Uint8ClampedArray

/**
 * 넓이 평균으로 줄인다. 키우지는 않는다.
 * 원본 줄을 하나씩 가로로 줄여 결과 줄에 더하므로 덧메모리는 줄 하나뿐이다.
 */
export function shrinkArea<T extends Pixels>(src: T, w: number, h: number, ch: number, nw: number, nh: number): T {
  if (nw >= w && nh >= h) return src
  const Ctor = src.constructor as { new (n: number): T }
  const max = src instanceof Uint16Array ? 65535 : 255
  const out = new Ctor(nw * nh * ch)
  // 가로 겹침 표: 결과 칸 x 가 덮는 원본 칸 [x0[x], x1[x]] 와 양 끝 가중치
  const sx = w / nw
  const x0 = new Int32Array(nw)
  const x1 = new Int32Array(nw)
  const wa = new Float32Array(nw)
  const wb = new Float32Array(nw)
  for (let x = 0; x < nw; x++) {
    const a = x * sx
    const b = Math.min(w, (x + 1) * sx)
    x0[x] = Math.floor(a)
    x1[x] = Math.min(w - 1, Math.ceil(b) - 1)
    const inv = 1 / (b - a)
    wa[x] = (Math.min(b, x0[x] + 1) - a) * inv
    wb[x] = x1[x] > x0[x] ? (b - x1[x]) * inv : 0
    // 가운데 칸 가중치는 inv — 아래에서 다시 구한다
  }
  const invX = 1 / sx
  const acc = new Float32Array(nw * ch)
  const sy = h / nh
  for (let y = 0; y < nh; y++) {
    const a = y * sy
    const b = Math.min(h, (y + 1) * sy)
    const j0 = Math.floor(a)
    const j1 = Math.min(h - 1, Math.ceil(b) - 1)
    const invY = 1 / (b - a)
    acc.fill(0)
    for (let j = j0; j <= j1; j++) {
      const wy = (Math.min(b, j + 1) - Math.max(a, j)) * invY
      if (wy <= 0) continue
      const base = j * w * ch
      const mid = invX * wy
      if (ch === 3) {
        for (let x = 0, d = 0; x < nw; x++, d += 3) {
          const last = x1[x]
          let i = base + x0[x] * 3
          const end = base + last * 3
          let wt = wa[x] * wy
          let r = src[i] * wt
          let g = src[i + 1] * wt
          let bl = src[i + 2] * wt
          for (i += 3; i < end; i += 3) {
            r += src[i] * mid
            g += src[i + 1] * mid
            bl += src[i + 2] * mid
          }
          if (end > base + x0[x] * 3) {
            wt = wb[x] * wy
            r += src[end] * wt
            g += src[end + 1] * wt
            bl += src[end + 2] * wt
          }
          acc[d] += r
          acc[d + 1] += g
          acc[d + 2] += bl
        }
      } else if (ch === 4) {
        for (let x = 0, d = 0; x < nw; x++, d += 4) {
          let i = base + x0[x] * 4
          const end = base + x1[x] * 4
          let wt = wa[x]
          let r = src[i] * wt
          let g = src[i + 1] * wt
          let bl = src[i + 2] * wt
          let al = src[i + 3] * wt
          if (end > i) {
            for (i += 4; i < end; i += 4) {
              r += src[i] * invX
              g += src[i + 1] * invX
              bl += src[i + 2] * invX
              al += src[i + 3] * invX
            }
            wt = wb[x]
            r += src[end] * wt
            g += src[end + 1] * wt
            bl += src[end + 2] * wt
            al += src[end + 3] * wt
          }
          acc[d] += r * wy
          acc[d + 1] += g * wy
          acc[d + 2] += bl * wy
          acc[d + 3] += al * wy
        }
      } else {
        for (let x = 0; x < nw; x++) {
          const d = x * ch
          const first = x0[x]
          const last = x1[x]
          for (let c = 0; c < ch; c++) {
            let v = src[base + first * ch + c] * wa[x]
            for (let i = first + 1; i < last; i++) v += src[base + i * ch + c] * invX
            if (last > first) v += src[base + last * ch + c] * wb[x]
            acc[d + c] += v * wy
          }
        }
      }
    }
    const d = y * nw * ch
    for (let k = 0; k < nw * ch; k++) {
      const v = acc[k] + 0.5
      out[d + k] = v < 0 ? 0 : v > max ? max : v
    }
  }
  return out
}
