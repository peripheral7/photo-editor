// 기본 모습: 정보 · 기본 그림(긴 변 1500) · 분석 그림(선형 실수) 저장
import { NEF } from './paths.mjs'

export default async (ctx) => {
  await ctx.setFile(process.env.RAWQ_FILE ?? NEF)
  const info = await ctx.ev('window.E.loadFile()')
  console.log(JSON.stringify(info))
  ctx.json('info', info)
  ctx.png('default', await ctx.ev('window.E.toUrl(window.E.thumb({}, 1500))'))
  const b64 = await ctx.ev(`(() => {
    const a = window.E.R.readAnalysis(1024)
    const u = new Uint8Array(a.data.buffer)
    let s = ''
    for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768))
    return JSON.stringify({ w: a.width, h: a.height, b: btoa(s) })
  })()`)
  const a = JSON.parse(b64)
  ctx.bin(`analysis-${a.w}x${a.h}`, a.b)
  console.log('analysis', a.w, a.h)
}
