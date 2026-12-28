// 사용자가 정한 자동조정 결과 — 실사진의 분석 그림으로 지킨다. 값을 바꾸면 사용자 확인
import { describe, expect, it } from 'vitest'
import { analyze, autoAdjust, predict, rawDetail } from '../../src/auto'
import type { AnalysisImage, ImageMeta } from '../../src/core/types'
import { existsSync, readFileSync } from 'node:fs'

interface Case {
  width: number
  height: number
  whiteLevel: number
  meta: { iso: number; shutter: number; aperture: number; format: string }
  data: string
}

function load(c: Case): { img: AnalysisImage; meta: ImageMeta } {
  const bin = atob(c.data)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  const u = new Uint16Array(bytes.buffer)
  const data = new Float32Array(u.length)
  for (let i = 0; i < u.length; i++) data[i] = (u[i] / 65535) ** 2 * c.whiteLevel
  const meta: ImageMeta = { fileName: 'case', fileSize: 0, width: c.width, height: c.height, bitDepth: 16, ...c.meta }
  return { img: { width: c.width, height: c.height, data }, meta }
}

// 실사진 자료 git 밖
const SNOW = 'tests/assets/big/snow-evening.json'
const snow: Case | null = existsSync(SNOW) ? (JSON.parse(readFileSync(SNOW, 'utf8')) as Case) : null

describe('사용자가 정한 결과', () => {
  // 눈 오는 저녁: 「균형」이 중간 밝기를 조금 내리고 대비를 넓힌 쪽이 좋다(사용자 정함)
  it.skipIf(!snow)('눈 오는 저녁 RAW — 균형은 조금 어둡게, 대비는 넓게', () => {
    if (!snow) return
    const { img, meta } = load(snow)
    const stats = analyze(img, { meta, linearSource: true, whiteLevel: snow.whiteLevel })
    const before = predict(stats)
    const patch = autoAdjust(stats, 'balanced', { meta, linearSource: true })
    const after = predict(stats, patch)
    expect(before && after).toBeTruthy()
    if (!before || !after) return
    const light = patch.light ?? {}
    expect(light.exposure).toBeLessThanOrEqual(-0.25)
    expect(light.exposure).toBeGreaterThanOrEqual(-0.75)
    expect(light.whites).toBeGreaterThanOrEqual(25)
    expect(light.blacks).toBeLessThanOrEqual(-25)
    // 중간 밝기는 0.03..0.10 내려가고, 5%..95% 폭은 넓어진다
    expect(before.p50 - after.p50).toBeGreaterThan(0.03)
    expect(before.p50 - after.p50).toBeLessThan(0.1)
    expect(after.p95 - after.p05).toBeGreaterThan(before.p95 - before.p05 + 0.03)
    // 밝은 곳은 더 밝아지지 않는다
    expect(after.p95).toBeLessThan(before.p95 + 0.01)
  })

  it('RAW 처음 값 — ISO 가 높으면 선명은 줄고 노이즈 줄이기는 는다', () => {
    const low = rawDetail({ iso: 100 })
    const high = rawDetail({ iso: 6400 })
    expect(low.sharpen).toBeGreaterThan(high.sharpen)
    expect(low.noise).toBe(0)
    expect(high.noise).toBeGreaterThan(20)
    expect(low.colorNoise).toBeGreaterThanOrEqual(25)
    expect(high.colorNoise).toBeGreaterThanOrEqual(low.colorNoise)
    expect(high.sharpenMasking).toBeGreaterThan(low.sharpenMasking)
    expect(rawDetail().sharpen).toBe(low.sharpen)
  })
})
