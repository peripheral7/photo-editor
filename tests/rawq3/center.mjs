// 디코더 결과(선형 sRGB)의 가운데 512² 평균 — 0점(black)을 뺀 부호 있는 값으로. 음수 화소 비율도
import { join } from 'node:path'
import { ASSETS, BIG_DNG, SET } from './paths.mjs'

const FILES = (process.env.FILES ?? '2.NEF,6.NEF,0-MCG_4583.NEF,big.dng,scene.dng,ramp.dng').split(',')

export default async (ctx) => {
  const out = {}
  for (const f of FILES) {
    await ctx.setFile(f.endsWith('.NEF') ? join(SET, f) : f === 'big.dng' ? BIG_DNG : join(ASSETS, f))
    const r = await ctx.ev(`(async () => {
      const { decoder } = await import('/src/decode/index.ts')
      const t0 = performance.now()
      const img = await decoder.decode(document.getElementById('file').files[0])
      const ms = performance.now() - t0
      const p = img.pixels
      const b = p.black || 0
      const k = 65535 / (65535 - b)
      const W = img.width, H = img.height, C = p.channels, d = p.data
      const n = Math.min(512, W, H) & ~1
      const x0 = (W - n) >> 1, y0 = (H - n) >> 1
      const s = [0, 0, 0], neg = [0, 0, 0], floor = [0, 0, 0]
      for (let y = y0; y < y0 + n; y++) for (let x = x0; x < x0 + n; x++) { const i = (y * W + x) * C; for (let c = 0; c < 3; c++) { const v = (d[i + c] - b) * k; s[c] += v; if (v < 0) neg[c]++; if (d[i + c] === 0) floor[c]++ } }
      const N = n * n
      // 그림 전체의 최솟값(0점 아래 여유가 넉넉한지)
      let mn = 65535
      for (let i = 0; i < d.length; i += 97) if (d[i] < mn) mn = d[i]
      return { ms: Math.round(ms), black: b, baseExposure: img.baseExposure, whiteLevel: img.whiteLevel, mean: s.map((v) => v / N), neg: neg.map((v) => v / N), floor: floor.map((v) => v / N), min: mn, size: [W, H] }
    })()`)
    out[f] = r
    const rnd = (a) => a.map((v) => Math.round(v * 100) / 100)
    console.log(f, 'ms', r.ms, 'black', r.black, 'baseEV', r.baseExposure, 'white', r.whiteLevel, '평균', rnd(r.mean), '음수 비율', r.neg.map((v) => v.toFixed(3)), '바닥(저장 0) 비율', r.floor.map((v) => v.toExponential(1)), '최소 저장값', r.min)
  }
  ctx.json('center', out)
}
