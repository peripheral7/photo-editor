// 속도: RAW 열기(디코드 · setImage · 온 크기까지 · 가장 긴 멈춤)와 100% 프레임 시간
import { join } from 'node:path'
import { BIG_DNG, SET } from './paths.mjs'

const FILES = (process.env.FILES ?? '2.NEF,6.NEF,0-MCG_4583.NEF,2.NEF,6.NEF,big.dng').split(',')

export default async (ctx) => {
  await ctx.ev(`import('/src/auto/index.ts').then((m) => { window.__auto = m })`)
  const rows = []
  for (const f of FILES) {
    await ctx.setFile(f === 'big.dng' ? BIG_DNG : join(SET, f))
    const info = await ctx.ev('window.E.loadFile()')
    const row = { file: f, decodeMs: info.decodeMs, setImageMs: info.setImageMs, fullMs: info.fullMs, stall: info.longestStall, upload: Math.round(info.syncTimings.upload), guideA: Math.round(info.syncTimings.guideA), guides: Math.round(info.syncTimings.guides) }
    rows.push(row)
    console.log(JSON.stringify(row))
  }
  // 프레임 시간(100%, 1600×1000) — 마지막에 올린 그림
  const det = await ctx.ev(`window.__auto.rawDetail({ iso: 3200 })`)
  const m = await ctx.ev(`(() => {
    const med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1]
    const time = (patch) => { const ts = []; for (let i = 0; i < 7; i++) ts.push(window.E.frame({ ...patch, light: { contrast: i } }, { width: 1600, height: 1000, scale: 1, cx: 0.5, cy: 0.5 })); return Math.round(med(ts.slice(1)) * 10) / 10 }
    return { none: time({}), sharpen: time({ detail: { sharpen: 21, sharpenMasking: 46 } }), noise: time({ detail: { noise: 32 } }), color: time({ detail: { colorNoise: 26 } }), rawDefault: time({ detail: ${JSON.stringify(det)} }) }
  })()`)
  console.log('frame ms', JSON.stringify(m))
  ctx.json('time', { rows, frame: m })
}
