// 자동조정 × 엔진 맞춰 보기 — 진짜 엔진으로 전후를 그려 모델 예측과 견준다. Playwright 가 window.runCheck() 를 부른다.
import sceneUrl from '../../assets/scene.png?inline'
import { analyze, AUTO_CONCEPTS, autoAdjust, predict } from '../../../src/auto'
import type { Stats } from '../../../src/auto'
import { linearToSrgb } from '../../../src/core/color'
import { defaultParams } from '../../../src/core/defaults'
import type { AnalysisImage, DecodedImage, ImageMeta, TonePatch } from '../../../src/core/types'
import { createRenderer } from '../../../src/engine'
import { applyPatch, resolveParams } from '../../../src/looks'
import { readPng } from '../png'
import * as S from '../synth'

const THUMB = 240

const meta = (w: number, h: number, bitDepth: 8 | 16): ImageMeta => ({ fileName: 'check', fileSize: 0, format: 'TEST', width: w, height: h, bitDepth })

// 선형 그림 → 8비트 sRGB 원본
function asSrgb(img: AnalysisImage): DecodedImage {
  const d = new Uint8ClampedArray(img.width * img.height * 4)
  for (let i = 0; i < img.width * img.height; i++) {
    for (let k = 0; k < 3; k++) d[i * 4 + k] = Math.round(linearToSrgb(img.data[i * 3 + k]) * 255)
    d[i * 4 + 3] = 255
  }
  return { kind: 'bitmap', width: img.width, height: img.height, pixels: { type: 'u8', data: d }, baseExposure: 0, whiteLevel: 1, meta: meta(img.width, img.height, 8) }
}

// 선형 그림(1 초과 포함) → 선형 16비트 RAW 원본. 어둡게 담고 baseExposure 로 되돌린다
function asRaw(img: AnalysisImage, white: number): DecodedImage {
  const d = new Uint16Array(img.width * img.height * 3)
  for (let i = 0; i < d.length; i++) d[i] = Math.round((Math.min(img.data[i], white) / white) * 65535)
  return { kind: 'raw', width: img.width, height: img.height, pixels: { type: 'u16', data: d, channels: 3, linear: true }, baseExposure: Math.log2(white), whiteLevel: white, meta: meta(img.width, img.height, 16) }
}

interface Measure {
  p05: number
  p50: number
  p95: number
  p99: number
  mean: number
  clip: number
}

// 그린 결과의 표시 밝기
function measure(im: ImageData): Measure {
  const n = im.width * im.height
  const hist = new Uint32Array(256)
  let sum = 0
  let clip = 0
  for (let i = 0; i < n; i++) {
    const r = im.data[i * 4]
    const g = im.data[i * 4 + 1]
    const b = im.data[i * 4 + 2]
    // 모델과 같은 잣대: 선형 밝기를 인코딩한 값
    const y = 0.2126 * lin[r] + 0.7152 * lin[g] + 0.0722 * lin[b]
    const l = linearToSrgb(y)
    hist[Math.min(255, Math.round(l * 255))]++
    sum += l
    if (Math.max(r, g, b) >= 252) clip++
  }
  const q = (x: number): number => {
    let acc = 0
    for (let i = 0; i < 256; i++) {
      acc += hist[i]
      if (acc >= x * n) return i / 255
    }
    return 1
  }
  return { p05: q(0.05), p50: q(0.5), p95: q(0.95), p99: q(0.99), mean: sum / n, clip: clip / n }
}

const lin = new Float32Array(256)
for (let i = 0; i < 256; i++) lin[i] = i / 255 <= 0.04045 ? i / 255 / 12.92 : Math.pow((i / 255 + 0.055) / 1.055, 2.4)

export interface CheckRow {
  name: string
  concept: string
  patch: TonePatch
  /** 엔진이 그린 값 */
  before: Measure
  after: Measure
  /** 모델이 예측한 값 */
  model0: { p05: number; p50: number; p95: number; p99: number }
  model1: { p05: number; p50: number; p95: number; p99: number }
  flags: Stats['flags']
  ms: { analyze: number; solve: number }
}

async function runCheck(): Promise<{ rows: CheckRow[]; caps: unknown; sheet: { width: number; height: number } }> {
  const canvas = document.getElementById('c') as HTMLCanvasElement
  const R = createRenderer(canvas)
  const png = await readPng(sceneUrl, 600)
  const good = S.goodScene()
  const cases: [string, DecodedImage, string][] = [
    ['png', asSrgb(png), 'balanced'],
    ['png 어둡게', asSrgb(S.exposed(png, -2)), 'balanced'],
    ['png 밝게', asSrgb(S.exposed(png, 1.3)), 'balanced'],
    ['png 대비 낮게', asSrgb(S.flattened(png)), 'balanced'],
    ['png 안개', asSrgb(S.hazed(png)), 'balanced'],
    ['좋은 사진', asSrgb(good), 'balanced'],
    ['어둡게', asSrgb(S.exposed(good, -2)), 'balanced'],
    ['푸르게', asSrgb(S.tinted(good, -40)), 'balanced'],
    ['누렇게', asSrgb(S.tinted(good, 40)), 'balanced'],
    ['야경', asSrgb(S.nightScene()), 'balanced'],
    ['인물', asSrgb(S.portraitScene()), 'portrait'],
    ['역광', asSrgb(S.backlitScene()), 'balanced'],
    ['눈밭', asSrgb(S.snowScene()), 'balanced'],
    ['문서', asSrgb(S.documentScene()), 'clean'],
    ['RAW', asRaw(S.rawScene(0), 4), 'balanced'],
    ['RAW 어둡게', asRaw(S.rawScene(-1.5), 4), 'balanced'],
    ['RAW 밝게', asRaw(S.rawScene(1), 4), 'balanced'],
  ]
  for (const c of AUTO_CONCEPTS) if (c.id !== 'balanced') cases.push([`png/${c.id}`, asSrgb(png), c.id])

  const sheet = document.getElementById('sheet') as HTMLCanvasElement
  const cols = 3
  const cellW = THUMB * 2 + 12
  const cellH = Math.round(THUMB * 0.67) + 22
  sheet.width = cols * cellW
  sheet.height = Math.ceil(cases.length / cols) * cellH
  sheet.style.width = `${sheet.width}px`
  sheet.style.height = `${sheet.height}px`
  const ctx = sheet.getContext('2d') as CanvasRenderingContext2D
  ctx.fillStyle = '#1c1c1e'
  ctx.fillRect(0, 0, sheet.width, sheet.height)
  ctx.font = '12px sans-serif'

  const rows: CheckRow[] = []
  let k = 0
  for (const [name, img, concept] of cases) {
    const linearSource = img.pixels.type === 'u16' && img.pixels.linear
    R.setImage(img)
    const t0 = performance.now()
    const stats = analyze(R.readAnalysis(256), { linearSource, whiteLevel: img.whiteLevel }) as Stats
    const t1 = performance.now()
    const patch = autoAdjust(stats, concept)
    const t2 = performance.now()
    const p0 = defaultParams()
    const p1 = applyPatch(p0, patch)
    const a = R.renderThumb(resolveParams(p0, { linearSource }), THUMB)
    const b = R.renderThumb(resolveParams(p1, { linearSource }), THUMB)
    const m0 = predict(stats)!
    const m1 = predict(stats, patch)!
    rows.push({
      name,
      concept,
      patch: { wb: patch.wb, light: patch.light, presence: patch.presence },
      before: measure(a),
      after: measure(b),
      model0: { p05: m0.p05, p50: m0.p50, p95: m0.p95, p99: m0.p99 },
      model1: { p05: m1.p05, p50: m1.p50, p95: m1.p95, p99: m1.p99 },
      flags: stats.flags,
      ms: { analyze: t1 - t0, solve: t2 - t1 },
    })
    const x = (k % cols) * cellW
    const y = Math.floor(k / cols) * cellH
    ctx.putImageData(a, x + 2, y + 2)
    ctx.putImageData(b, x + 6 + THUMB, y + 2)
    ctx.fillStyle = '#ddd'
    ctx.fillText(`${name} · ${concept}`, x + 4, y + cellH - 6)
    k++
  }
  return { rows, caps: R.caps, sheet: { width: sheet.width, height: sheet.height } }
}

declare global {
  interface Window {
    runCheck: typeof runCheck
  }
}
window.runCheck = runCheck
