// 줄이기 필터: 고른 면은 그대로, 가장자리는 또렷하게, 원본 크기로 그리는 계획
import { describe, expect, it } from 'vitest'
import { lanczosTaps, shrinkCols, shrinkRows } from '../../src/export/lanczos'
import { planRender, planSize } from '../../src/export/size'
import { DEFAULT_SETTINGS } from '../../src/export/settings'

function shrink(src: Uint8ClampedArray, w: number, h: number, nw: number, nh: number, from = { x: 0, y: 0, w, h }): Uint8ClampedArray {
  const tx = lanczosTaps(from.x, from.w, nw, w)
  const ty = lanczosTaps(from.y, from.h, nh, h)
  const mid = new Float32Array(nw * h * 4)
  shrinkRows(src, w, h, tx, nw, mid)
  const out = new Uint8ClampedArray(nw * nh * 4)
  shrinkCols(mid, nw, 0, ty, 0, nh, out)
  return out
}

describe('Lanczos 줄이기', () => {
  it('탭 무게의 합은 1, 범위는 원본 안', () => {
    for (const [span, n, limit] of [[6016, 1080, 6016], [1000, 999, 1000], [333.5, 100, 400]] as const) {
      const t = lanczosTaps(3.25, span, n, limit)
      for (let i = 0; i < n; i++) {
        let sum = 0
        for (let k = 0; k < t.count[i]; k++) sum += t.weight[i * t.size + k]
        expect(sum).toBeCloseTo(1, 4)
        expect(t.start[i]).toBeGreaterThanOrEqual(0)
        expect(t.start[i] + t.count[i]).toBeLessThanOrEqual(limit)
      }
    }
  })
  it('고른 면은 값이 그대로', () => {
    const w = 97
    const h = 61
    const src = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < w * h; i++) src.set([40, 128, 250, 255], i * 4)
    const out = shrink(src, w, h, 23, 17, { x: 2.5, y: 1.25, w: 90, h: 55 })
    for (let i = 0; i < 23 * 17; i++) expect([out[i * 4], out[i * 4 + 1], out[i * 4 + 2], out[i * 4 + 3]]).toEqual([40, 128, 250, 255])
  })
  it('가장자리: 5.57배 줄여도 한 화소 안에서 넘어간다(넓이 평균보다 무르지 않다)', () => {
    const w = 1114
    const h = 8
    const nw = 200
    const src = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) src.set(x < 557 ? [30, 30, 30, 255] : [220, 220, 220, 255], (y * w + x) * 4)
    const out = shrink(src, w, h, nw, 2)
    let steepest = 0
    for (let x = 1; x < nw; x++) steepest = Math.max(steepest, out[x * 4] - out[(x - 1) * 4])
    // 계단 190 의 대부분이 한 칸에
    expect(steepest).toBeGreaterThan(190 * 0.8)
    expect(out[0]).toBe(30)
    expect(out[(nw - 1) * 4]).toBe(220)
  })
  it('띠로 나눠 줄여도 한 번에 줄인 것과 같다', () => {
    const w = 64
    const h = 90
    const nw = 20
    const nh = 31
    const src = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < src.length; i++) src[i] = (i * 2654435761) >>> 24
    const whole = shrink(src, w, h, nw, nh)
    const tx = lanczosTaps(0, w, nw, w)
    const ty = lanczosTaps(0, h, nh, h)
    const out = new Uint8ClampedArray(nw * nh * 4)
    for (let y = 0; y < nh; y += 7) {
      const end = Math.min(nh, y + 7)
      const top = ty.start[y]
      const rows = ty.start[end - 1] + ty.count[end - 1] - top
      const mid = new Float32Array(nw * rows * 4)
      shrinkRows(src.subarray(top * w * 4, (top + rows) * w * 4), w, rows, tx, nw, mid)
      const band = new Uint8ClampedArray(nw * (end - y) * 4)
      shrinkCols(mid, nw, top, ty, y, end, band)
      out.set(band, y * nw * 4)
    }
    expect(Array.from(out)).toEqual(Array.from(whole))
  })
})

describe('내보내기 그리기 계획', () => {
  const out = { width: 4016, height: 6016 }
  it('파일(full)은 줄이는 크기도 원본 크기로 그린다 — 인스타 세로 1080×1350 · 긴 변 1080', () => {
    for (const st of [{ sizeMode: 'fixed', fixedW: 1080, fixedH: 1350, fit: 'cover' }, { sizeMode: 'absolute', absKind: 'long', absPixels: 1080 }, { sizeMode: 'percent', percent: 50 }] as const) {
      const plan = planSize(out, { ...DEFAULT_SETTINGS, ...st })
      const r = planRender(out, plan, true)
      expect(r.maxEdge).toBe(6016)
      expect([r.width, r.height]).toEqual([4016, 6016])
      expect(r.resample).toBe(true)
      expect(r.sw / r.sh).toBeCloseTo(plan.drawW / plan.drawH, 2)
      // 빠른 길은 작게
      expect(planRender(out, plan).maxEdge).toBeLessThan(6016)
    }
  })
  it('원본 크기는 어느 길이든 화소 그대로', () => {
    const plan = planSize(out, { ...DEFAULT_SETTINGS, sizeMode: 'original' })
    expect(planRender(out, plan, true)).toEqual(planRender(out, plan))
    expect(planRender(out, plan, true).resample).toBe(false)
  })
})
