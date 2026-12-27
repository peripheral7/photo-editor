// 길잡이 판(CPU) — 작은 선형 그림에서 경계를 지키는 흐림 계수를 만든다.
// 빠른 guided filter: 낮은 해상도에서 (a, b) 를 구해 두고, 셰이더가 화소마다 q = a·L + b 로 편다.
//   넓은 판   하이라이트 · 섀도가 보는 「주변 밝기」(로그)
//   명료도 판 중간 크기 대비
//   안개 판   어두운 채널(대기광으로 나눈 값)
import { LUMA_B, LUMA_G, LUMA_R } from '../core/color'
import type { AnalysisImage } from '../core/types'
import { AIR_MIN, AIR_RADIUS, AIR_TOP, CLARITY_EDGE_VAR, CLARITY_RADIUS, DARK_EPS, DARK_RADIUS, DARK_SMOOTH, LOG_EPS, WIDE_EDGE_VAR, WIDE_RADIUS } from './tuning'

export interface GuideMaps {
  width: number
  height: number
  /** RGBA: 넓은 판 a · b, 명료도 판 a · b */
  tone: Float32Array
  /** RGBA: 안개 판 a · b, 0, 0 */
  haze: Float32Array
  /** 대기광(선형 RGB, 분석 그림과 같은 단위) */
  air: [number, number, number]
}

/** 가장자리에서 창을 줄이는 상자 평균 */
export function boxBlur(src: Float32Array, w: number, h: number, r: number, out?: Float32Array): Float32Array {
  const dst = out ?? new Float32Array(w * h)
  const tmp = new Float32Array(w * h)
  const pre = new Float64Array(Math.max(w, h) + 1)
  for (let y = 0; y < h; y++) {
    const o = y * w
    pre[0] = 0
    for (let x = 0; x < w; x++) pre[x + 1] = pre[x] + src[o + x]
    for (let x = 0; x < w; x++) {
      const a = x - r < 0 ? 0 : x - r
      const b = x + r + 1 > w ? w : x + r + 1
      tmp[o + x] = (pre[b] - pre[a]) / (b - a)
    }
  }
  for (let x = 0; x < w; x++) {
    pre[0] = 0
    for (let y = 0; y < h; y++) pre[y + 1] = pre[y] + tmp[y * w + x]
    for (let y = 0; y < h; y++) {
      const a = y - r < 0 ? 0 : y - r
      const b = y + r + 1 > h ? h : y + r + 1
      dst[y * w + x] = (pre[b] - pre[a]) / (b - a)
    }
  }
  return dst
}

/** 창 안 가장 작은 값 */
export function minFilter(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h)
  const dst = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const o = y * w
    for (let x = 0; x < w; x++) {
      const a = x - r < 0 ? 0 : x - r
      const b = x + r >= w ? w - 1 : x + r
      let m = src[o + a]
      for (let i = a + 1; i <= b; i++) if (src[o + i] < m) m = src[o + i]
      tmp[o + x] = m
    }
  }
  for (let y = 0; y < h; y++) {
    const a = y - r < 0 ? 0 : y - r
    const b = y + r >= h ? h - 1 : y + r
    for (let x = 0; x < w; x++) {
      let m = tmp[a * w + x]
      for (let i = a + 1; i <= b; i++) if (tmp[i * w + x] < m) m = tmp[i * w + x]
      dst[y * w + x] = m
    }
  }
  return dst
}

/**
 * 자기 자신을 길잡이로 한 guided filter 계수. 분산이 edgeVar 보다 훨씬 크면 a→1(경계 유지), 작으면 a→0(평균).
 * 보통 식(var/(var+eps))보다 가파르게 갈라, 결은 온전히 「세부」로 두고 센 경계는 온전히 지킨다.
 */
export function selfGuide(L: Float32Array, w: number, h: number, r: number, edgeVar: number): { a: Float32Array; b: Float32Array } {
  const n = w * h
  const sq = new Float32Array(n)
  for (let i = 0; i < n; i++) sq[i] = L[i] * L[i]
  const mean = boxBlur(L, w, h, r)
  const mean2 = boxBlur(sq, w, h, r)
  const a = new Float32Array(n)
  const b = new Float32Array(n)
  const e2 = edgeVar * edgeVar
  for (let i = 0; i < n; i++) {
    const v = Math.max(0, mean2[i] - mean[i] * mean[i])
    const k = (v * v) / (v * v + e2)
    a[i] = k
    b[i] = (1 - k) * mean[i]
  }
  const r2 = Math.max(1, r >> 1)
  return { a: boxBlur(boxBlur(a, w, h, r), w, h, r2), b: boxBlur(boxBlur(b, w, h, r), w, h, r2) }
}

/** 대기광: 어두운 채널이 가장 밝은(안개가 가장 짙은) 곳의 색 */
export function estimateAir(img: AnalysisImage, dark: Float32Array): [number, number, number] {
  const n = img.width * img.height
  const d = img.data
  // 어두운 채널 윗부분 문턱(히스토그램)
  let mx = 0
  for (let i = 0; i < n; i++) if (dark[i] > mx) mx = dark[i]
  if (mx <= 0) return [1, 1, 1]
  const bins = new Uint32Array(1024)
  for (let i = 0; i < n; i++) bins[Math.min(1023, Math.floor((dark[i] / mx) * 1023))]++
  const need = Math.max(8, Math.floor(n * AIR_TOP))
  let acc = 0
  let cut = 1023
  for (; cut > 0; cut--) {
    acc += bins[cut]
    if (acc >= need) break
  }
  const thr = (cut / 1023) * mx
  let r = 0
  let g = 0
  let b = 0
  let c = 0
  for (let i = 0; i < n; i++) {
    if (dark[i] < thr) continue
    r += d[i * 3]
    g += d[i * 3 + 1]
    b += d[i * 3 + 2]
    c++
  }
  if (c === 0) return [1, 1, 1]
  r /= c
  g /= c
  b /= c
  // 색이 너무 치우친 대기광은 회색 쪽으로(색 틀어짐 방지)
  const y = LUMA_R * r + LUMA_G * g + LUMA_B * b
  const mix = 0.35
  r += (y - r) * mix
  g += (y - g) * mix
  b += (y - b) * mix
  const top = Math.max(r, g, b, 1e-4)
  const floor = Math.max(AIR_MIN, top * 0.5)
  return [Math.max(r, floor), Math.max(g, floor), Math.max(b, floor)]
}

export function buildGuides(img: AnalysisImage): GuideMaps {
  const w = img.width
  const h = img.height
  const n = w * h
  const d = img.data
  const edge = Math.max(w, h)
  const L = new Float32Array(n)
  const mn = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const r = d[i * 3]
    const g = d[i * 3 + 1]
    const b = d[i * 3 + 2]
    L[i] = Math.log2(Math.max(LUMA_R * r + LUMA_G * g + LUMA_B * b, LOG_EPS))
    mn[i] = Math.max(0, Math.min(r, g, b))
  }
  const wide = selfGuide(L, w, h, Math.max(2, Math.round(edge * WIDE_RADIUS)), WIDE_EDGE_VAR)
  const clar = selfGuide(L, w, h, Math.max(1, Math.round(edge * CLARITY_RADIUS)), CLARITY_EDGE_VAR)
  const tone = new Float32Array(n * 4)
  for (let i = 0; i < n; i++) {
    tone[i * 4] = wide.a[i]
    tone[i * 4 + 1] = wide.b[i]
    tone[i * 4 + 2] = clar.a[i]
    tone[i * 4 + 3] = clar.b[i]
  }

  // 안개: 대기광으로 나눈 화소 최솟값 m → 묶음 최솟값 → m 을 길잡이로 다듬기
  const rd = Math.round(edge * DARK_RADIUS)
  const air = estimateAir(img, minFilter(mn, w, h, Math.max(1, Math.round(edge * AIR_RADIUS))))
  const m = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const v = Math.min(d[i * 3] / air[0], d[i * 3 + 1] / air[1], d[i * 3 + 2] / air[2])
    m[i] = v < 0 ? 0 : v > 1 ? 1 : v
  }
  const dark = rd > 0 ? minFilter(m, w, h, rd) : m
  const rg = Math.max(rd * 2, Math.round(edge * DARK_SMOOTH))
  const mm = new Float32Array(n)
  const md = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    mm[i] = m[i] * m[i]
    md[i] = m[i] * dark[i]
  }
  const meanM = boxBlur(m, w, h, rg)
  const meanD = boxBlur(dark, w, h, rg)
  const meanMM = boxBlur(mm, w, h, rg)
  const meanMD = boxBlur(md, w, h, rg)
  const ha = new Float32Array(n)
  const hb = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const varM = Math.max(0, meanMM[i] - meanM[i] * meanM[i])
    const cov = meanMD[i] - meanM[i] * meanD[i]
    const a = Math.max(0, Math.min(1, cov / (varM + DARK_EPS)))
    ha[i] = a
    hb[i] = meanD[i] - a * meanM[i]
  }
  const ha2 = boxBlur(ha, w, h, rg)
  const hb2 = boxBlur(hb, w, h, rg)
  const haze = new Float32Array(n * 4)
  for (let i = 0; i < n; i++) {
    haze[i * 4] = ha2[i]
    haze[i * 4 + 1] = hb2[i]
  }
  return { width: w, height: h, tone, haze, air }
}
