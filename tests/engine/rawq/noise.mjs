// 밝기 노이즈 줄이기: 100% 그림(결이 있는 곳 · 어두운 곳)과 프레임 시간
import { NEF } from './paths.mjs'

// 글자 · 돋을새김(결) + 하늘(평평한 곳)
const DETAIL = { cx: 0.42, cy: 0.47 }
// 기둥 아래 그늘
const DARK = { cx: 594 / 6016, cy: 3424 / 4016 }
const base = "sharpen: 21, sharpenRadius: 1, sharpenMasking: 46, colorNoise: 26"

export default async (ctx) => {
  await ctx.setFile(NEF)
  const info = await ctx.ev('window.E.loadFile()')
  console.log('ready', info.readyAtOnce, 'setImage', info.setImageMs, 'full', info.fullMs)
  const shot = async (name, patch, view) =>
    ctx.png(name, await ctx.ev(`(() => { window.E.frame(${patch}, ${JSON.stringify(view)}); return window.E.toUrl(window.E.grab()) })()`))
  for (const n of [0, 32, 60, 100]) {
    await shot(`noise-detail-${n}`, `{ detail: { ${base}, noise: ${n} } }`, { width: 760, height: 520, scale: 1, ...DETAIL })
    await shot(`noise-dark-${n}`, `{ light: { exposure: 1.5, shadows: 60 }, detail: { ${base}, noise: ${n} } }`, { width: 760, height: 520, scale: 1, ...DARK })
  }
  // 평평한 하늘의 알갱이 세기(이웃 화소 차이)와 글자 대비
  const m = await ctx.ev(`(() => {
    const out = {}
    for (const n of [0, 32, 60, 100]) {
      window.E.frame({ detail: { ${base}, noise: n } }, { width: 760, height: 520, scale: 1, cx: 0.75, cy: 0.2 })
      const sky = window.E.grab()
      out['sky' + n] = window.E.fineContrast(sky, [0.1, 0.1, 0.9, 0.9])
      window.E.frame({ detail: { ${base}, noise: n } }, { width: 760, height: 520, scale: 1, cx: ${DETAIL.cx}, cy: ${DETAIL.cy} })
      const d = window.E.grab()
      out['detailStd' + n] = window.E.stats(d, [0.1, 0.1, 0.9, 0.9]).std
      out['detailStep4_' + n] = window.E.fineContrast(d, [0.1, 0.1, 0.9, 0.9], 4)
    }
    // 프레임 시간(100%, 1600×1000)
    const med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1]
    const time = (patch) => { const ts = []; for (let i = 0; i < 7; i++) ts.push(window.E.frame({ ...patch, light: { contrast: i } }, { width: 1600, height: 1000, scale: 1, cx: 0.5, cy: 0.5 })); return Math.round(med(ts.slice(1)) * 10) / 10 }
    out.ms_none = time({})
    out.ms_sharpen = time({ detail: { sharpen: 21, sharpenMasking: 46 } })
    out.ms_noise = time({ detail: { noise: 32 } })
    out.ms_raw_default = time({ detail: { ${base}, noise: 32 } })
    return out
  })()`)
  console.log(JSON.stringify(m, (k, v) => (typeof v === 'number' ? Math.round(v * 10000) / 10000 : v)))
  ctx.json('noise-metrics', m)
}
