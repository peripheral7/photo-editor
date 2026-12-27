// 검정 받침 확인: LibRaw 를 그냥 풀 때와 userBlack = black − PED 로 풀 때의 카메라 원색 평균(가운데 512² · 가장 밝은 칸)
import { join } from 'node:path'
import { ASSETS, BIG_DNG, SET } from './paths.mjs'

const FILES = (process.env.FILES ? process.env.FILES.split(',') : ['2.NEF', '6.NEF', 'big.dng', 'scene.dng']).map((n) => (n.endsWith('.NEF') ? join(SET, n) : n === 'big.dng' ? BIG_DNG : join(ASSETS, n)))
const PED = Number(process.env.PED ?? 160)

export default async (ctx) => {
  const all = {}
  for (const f of FILES) {
    await ctx.setFile(f)
    const r = await ctx.ev(`(async () => {
      const wasm = (await import('/node_modules/libraw-wasm/dist/libraw.wasm?url')).default
      const m = await import('/node_modules/libraw-wasm/dist/libraw.js')
      window.__lr ??= await m.default({ locateFile: (n) => (n.endsWith('.wasm') ? wasm : n), print() {}, printErr() {} })
      const bytes = new Uint8Array(await document.getElementById('file').files[0].arrayBuffer())
      const run = (extra) => {
        const raw = new window.__lr.LibRaw()
        raw.open(bytes, { useCameraWb: true, useAutoWb: false, outputColor: 0, outputBps: 16, gamm: [1, 1, 0, 0, 0, 0], noAutoBright: true, highlight: 1, userQual: 3, userFlip: -1, halfSize: false, ...extra })
        const before = raw.metadata(true).color_data
        const img = raw.imageData()
        const after = raw.metadata(true).color_data
        const d = img.data, W = img.width, H = img.height, C = img.colors
        const box = (x0, y0, n) => { const s = [0, 0, 0], z = [0, 0, 0]; let k = 0; for (let y = y0; y < y0 + n; y++) for (let x = x0; x < x0 + n; x++) { const i = (y * W + x) * C; for (let c = 0; c < 3; c++) { s[c] += d[i + c]; if (d[i + c] === 0) z[c]++ } k++ } return { mean: s.map((v) => v / k), zero: z.map((v) => v / k) } }
        const n = Math.min(512, W, H) & ~1
        const center = box((W - n) >> 1, (H - n) >> 1, n)
        // 가장 밝은 64² 칸(넘치지 않은 것)
        let best = null
        for (let y = 0; y + 64 <= H; y += 64) for (let x = 0; x + 64 <= W; x += 64) { let s = 0; for (let j = 0; j < 64; j += 8) for (let i2 = 0; i2 < 64; i2 += 8) s += d[((y + j) * W + x + i2) * C + 1]; s /= 64; if (s < 20000 && (!best || s > best.s)) best = { s, x, y } }
        const bright = best ? box(best.x, best.y, 64) : null
        raw.delete()
        return { black0: before.black, max0: before.maximum, black1: after.black, max1: after.maximum, dmax: after.data_maximum, pre: after.pre_mul, center, bright, at: best && [best.x, best.y] }
      }
      const a = run({})
      const b = run({ userBlack: a.black0 - ${PED} })
      return { a, b }
    })()`)
    const { a, b } = r
    const name = f.split('/').pop()
    const pm = b.pre.slice(0, 3).map((v) => Math.min(v, 1))
    const ped = pm.map((v) => (PED * v * 65535) / b.max1)
    const k = b.max1 / (b.max1 - PED)
    const fix = (m) => m.map((v, c) => (v - ped[c]) * k)
    const rnd = (a2) => a2.map((v) => Math.round(v * 100) / 100)
    console.log(name, 'black', a.black0, '→', a.black1, '/', b.black1, 'max', a.max0, '→', a.max1, '/', b.max1, 'pre', rnd(b.pre))
    console.log('  받침(출력 단위)', rnd(ped), '배율', k.toFixed(5))
    console.log('  가운데 자르기', rnd(a.center.mean), '0 비율', rnd(a.center.zero))
    console.log('  가운데 받침 ', rnd(fix(b.center.mean)), '0 비율', b.center.zero.map((v) => v.toExponential(2)), ' 차(자르기/받침 − 1) %', rnd(a.center.mean.map((v, c) => (v / fix(b.center.mean)[c] - 1) * 100)))
    if (a.bright) console.log('  밝은 칸 자르기', rnd(a.bright.mean), '받침', rnd(fix(b.bright.mean)), '차 %', rnd(a.bright.mean.map((v, c) => (v / fix(b.bright.mean)[c] - 1) * 100)))
    all[name] = { a, b, ped, k }
  }
  ctx.json('pedestal', all)
}
