// 시험용 선 그림 — 반듯한 장면(창 격자 · 줄무늬)을 알려진 (기울임, 수직, 수평)으로 찍은 모습으로 그린다. 난수는 씨앗 고정.
import { orientedToPlane } from '../../src/core/geometry'
import type { Tilt } from '../../src/core/geometry'

export interface Gray {
  width: number
  height: number
  data: Uint8ClampedArray
  channels: 1
}

const rng = (seed: number): (() => number) => {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const frac = (v: number): number => v - Math.floor(v)

export interface SceneOptions {
  /** 창 칸 수(가로 · 세로). 0 이면 그쪽 선이 없다 */
  cols?: number
  rows?: number
  /** 장면이 있는 범위(결과 평면 0..1). 밖은 밋밋한 벽 */
  region?: { x0: number; x1: number; y0: number; y1: number }
  /** 밝기 차(0..255) · 노이즈 표준편차 */
  contrast?: number
  noise?: number
  seed?: number
}

/** tilt 로 반듯해지는 사진. 장면은 결과 평면에 그려져 있다 */
export function scene(width: number, height: number, tilt: Tilt, o: SceneOptions = {}): Gray {
  const cols = o.cols ?? 7
  const rows = o.rows ?? 6
  const reg = o.region ?? { x0: -9, x1: 9, y0: -9, y1: 9 }
  const contrast = o.contrast ?? 90
  const r = rng(o.seed ?? 1)
  const gauss = (): number => Math.sqrt(-2 * Math.log(Math.max(1e-9, r()))) * Math.cos(2 * Math.PI * r())
  const data = new Uint8ClampedArray(width * height)
  const SS = 3
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let sum = 0
      for (let j = 0; j < SS; j++)
        for (let i = 0; i < SS; i++) {
          const q = orientedToPlane(width, height, tilt, { x: (x + (i + 0.5) / SS) / width, y: (y + (j + 0.5) / SS) / height })
          let dark = false
          if (q.x >= reg.x0 && q.x <= reg.x1 && q.y >= reg.y0 && q.y <= reg.y1) {
            const inCol = cols > 0 ? frac(q.x * cols) > 0.3 && frac(q.x * cols) < 0.7 : true
            const inRow = rows > 0 ? frac(q.y * rows) > 0.3 && frac(q.y * rows) < 0.7 : true
            dark = cols > 0 || rows > 0 ? inCol && inRow : false
          }
          sum += dark ? 0 : 1
        }
      data[y * width + x] = 70 + (contrast * sum) / (SS * SS) + (o.noise ? gauss() * o.noise : 0)
    }
  return { width, height, data, channels: 1 }
}
