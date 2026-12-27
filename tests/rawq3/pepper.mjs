// +3EV 올린 100% 그림: 검은 점(후추)과 어두운 곳 색. 노이즈 줄이기 끔 / RAW 처음 값
import { join } from 'node:path'
import { SET } from './paths.mjs'

// [파일, 볼 자리들]
const SPOTS = {
  6: [{ n: 'sky', cx: 0.22, cy: 0.22 }, { n: 'wall', cx: 0.62, cy: 0.42 }],
  2: [{ n: 'trees', cx: 0.2, cy: 0.45 }, { n: 'ground', cx: 0.5, cy: 0.85 }],
}
const VIEW = { width: 700, height: 500, scale: 1 }
const EVS = (process.env.EVS ?? '3,0').split(',').map(Number)

// rawDetail(iso) 와 같은 식(src/auto/adjust.ts)
const rawDetail = `((iso) => { const C = window.__auto.COLOR, S = window.__auto.SCENE; const t = Math.min(1, Math.max(0, (Math.log2(iso) - Math.log2(S.ISO[0])) / (Math.log2(S.ISO[1]) - Math.log2(S.ISO[0])))); return window.__auto.rawDetail({ iso }) })`

export default async (ctx) => {
  await ctx.ev(`import('/src/auto/index.ts').then((m) => { window.__auto = m })`)
  const out = {}
  for (const id of Object.keys(SPOTS)) {
    await ctx.setFile(join(SET, `${id}.NEF`))
    const info = await ctx.ev('window.E.loadFile()')
    console.log(id, 'iso', info.meta.iso, 'baseEV', info.baseExposure.toFixed(3), 'white', info.whiteLevel.toFixed(3), 'decodeMs', info.decodeMs, 'setImage', info.setImageMs, 'full', info.fullMs, 'stall', info.longestStall)
    const det = await ctx.ev(`window.__auto.rawDetail({ iso: ${info.meta.iso} })`)
    console.log(id, 'rawDetail', JSON.stringify(det))
    for (const s of SPOTS[id]) {
      for (const ev of EVS) {
        for (const [mode, detail] of [['off', { noise: 0, colorNoise: 0, sharpen: 0 }], ['raw', det]]) {
          const patch = JSON.stringify({ light: { exposure: ev }, detail })
          const r = await ctx.ev(`(() => { window.E.frame(${patch}, ${JSON.stringify({ ...VIEW, cx: s.cx, cy: s.cy })}); const d = window.E.grab(); const st = window.E.stats(d); let black = 0, n = 0; for (let i = 0; i < d.data.length; i += 4) { n++; if (d.data[i] + d.data[i+1] + d.data[i+2] <= 6) black++ } return { url: window.E.toUrl(d), r: st.r, g: st.g, b: st.b, mean: st.mean, std: st.std, black: black / n, fine: window.E.fineContrast(d) } })()`)
          const key = `${id}-${s.n}-${mode}${ev === 3 ? '' : `-ev${ev}`}`
          ctx.png(`pepper-${key}`, r.url)
          delete r.url
          out[key] = r
          console.log(key, JSON.stringify(r, (k, v) => (typeof v === 'number' ? Math.round(v * 10000) / 10000 : v)))
        }
      }
    }
  }
  ctx.json('pepper', out)
}
