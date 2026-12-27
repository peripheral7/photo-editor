// 어두운 곳의 색: 섀도 +100 · 노출 +2 를 100% · 25% · 맞춤으로
import { NEF } from './paths.mjs'

const P = '{ light: { shadows: 100, exposure: 2 } }'
// 가장 어두운 곳(기둥 아래 그늘)
const SPOT = { cx: 594 / 6016, cy: 3424 / 4016 }

export default async (ctx) => {
  await ctx.setFile(NEF)
  const info = await ctx.ev('window.E.loadFile()')
  console.log('baseExposure', info.baseExposure, 'decodeMs', info.decodeMs)
  const shot = async (name, view) => {
    // 그린 그 자리에서 읽는다(다음 작업으로 넘어가면 캔버스가 비워진다)
    ctx.png(name, await ctx.ev(`(() => { window.E.frame(${P}, ${JSON.stringify(view)}); return window.E.toUrl(window.E.grab()) })()`))
  }
  await shot('shadow-100', { width: 800, height: 600, scale: 1, ...SPOT })
  await shot('shadow-25', { width: 800, height: 600, scale: 0.25, cx: 0.2, cy: 0.8 })
  ctx.png('shadow-fit', await ctx.ev(`window.E.toUrl(window.E.thumb(${P}, 1200))`))
  // 어두운 띠의 평균 색(맞춤 화면 기준)
  const st = await ctx.ev(`(() => { const d = window.E.thumb(${P}, 1200); const a = window.E.stats(d, [0.02, 0.62, 0.2, 0.98]); return { r: a.r, g: a.g, b: a.b } })()`)
  console.log('dark band mean (sRGB 0..1)', JSON.stringify(st))
}
