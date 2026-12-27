// 실사진 7장: RAW 처음 값의 100% 그림(평평한 곳 · 결이 있는 곳)과 맞춤 화면 색. 노이즈 줄이기 끔 / 처음 값 / 처음 값의 NR 만 바꾼 것
import { join } from 'node:path'
import { SET } from './paths.mjs'

const SPOTS = {
  '0-MCG_4583': [{ n: 'flat', cx: 0.15, cy: 0.15 }, { n: 'detail', cx: 0.47, cy: 0.37 }],
  1: [{ n: 'flat', cx: 0.75, cy: 0.3 }, { n: 'detail', cx: 0.3, cy: 0.45 }],
  2: [{ n: 'flat', cx: 0.3, cy: 0.15 }, { n: 'detail', cx: 0.67, cy: 0.65 }],
  3: [{ n: 'flat', cx: 0.1, cy: 0.5 }, { n: 'detail', cx: 0.75, cy: 0.6 }],
  4: [{ n: 'flat', cx: 0.45, cy: 0.3 }, { n: 'detail', cx: 0.65, cy: 0.7 }],
  5: [{ n: 'flat', cx: 0.85, cy: 0.5 }, { n: 'detail', cx: 0.5, cy: 0.75 }],
  6: [{ n: 'flat', cx: 0.22, cy: 0.22 }, { n: 'detail', cx: 0.52, cy: 0.82 }],
}
const VIEW = { width: 560, height: 400, scale: 1 }
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : Object.keys(SPOTS)
// 처음 값의 밝기 노이즈 줄이기에 곱할 배율들(NR_MAX 를 바꾸면 어떻게 보이는지)
const NR = (process.env.NR ?? '1').split(',').map(Number)
const EV = Number(process.env.EV ?? 0)

export default async (ctx) => {
  await ctx.ev(`import('/src/auto/index.ts').then((m) => { window.__auto = m })`)
  const out = {}
  const rnd = (k, v) => (typeof v === 'number' ? Math.round(v * 10000) / 10000 : v)
  for (const id of ONLY) {
    await ctx.setFile(join(SET, `${id}.NEF`))
    const info = await ctx.ev('window.E.loadFile()')
    const det = await ctx.ev(`window.__auto.rawDetail({ iso: ${info.meta.iso} })`)
    const row = { iso: info.meta.iso, baseExposure: info.baseExposure, whiteLevel: info.whiteLevel, decodeMs: info.decodeMs, setImageMs: info.setImageMs, fullMs: info.fullMs, stall: info.longestStall, det }
    console.log(id, JSON.stringify({ ...row, det: `${det.noise}/${det.colorNoise}/${det.sharpen}` }, rnd))
    // 맞춤 화면(처음 값)의 평균 색 · 어두운 쪽 색
    const fit = await ctx.ev(`(() => { const d = window.E.thumb(${JSON.stringify({ detail: det })}, 640); const a = window.E.stats(d); const px = []; for (let i = 0; i < d.data.length; i += 4) px.push([0.2126 * d.data[i] + 0.7152 * d.data[i + 1] + 0.0722 * d.data[i + 2], d.data[i], d.data[i + 1], d.data[i + 2]]); px.sort((p, q) => p[0] - q[0]); const n = Math.floor(px.length * 0.2); const s = [0, 0, 0]; for (let i = 0; i < n; i++) { s[0] += px[i][1]; s[1] += px[i][2]; s[2] += px[i][3] } const q = (f) => px[Math.floor(px.length * f)][0]; return { url: window.E.toUrl(d), mean: [a.r * 255, a.g * 255, a.b * 255], dark20: s.map((v) => v / n), p05: q(0.05), p50: q(0.5), p95: q(0.95) } })()`)
    ctx.png(`set-${id}-fit`, fit.url)
    delete fit.url
    row.fit = fit
    console.log(id, 'fit', JSON.stringify(fit, rnd))
    for (const s of SPOTS[id]) {
      const modes = [['off', { noise: 0, colorNoise: 0, sharpen: 0 }], ...NR.map((k) => [k === 1 ? 'raw' : `nr${k}`, { ...det, noise: Math.round(det.noise * k) }])]
      for (const [mode, detail] of modes) {
        const patch = JSON.stringify({ light: { exposure: EV }, detail })
        const r = await ctx.ev(`(() => { window.E.frame(${patch}, ${JSON.stringify({ ...VIEW, cx: s.cx, cy: s.cy })}); const d = window.E.grab(); const st = window.E.stats(d); let black = 0, n = 0; for (let i = 0; i < d.data.length; i += 4) { n++; if (d.data[i] + d.data[i+1] + d.data[i+2] <= 6) black++ } return { url: window.E.toUrl(d), r: st.r, g: st.g, b: st.b, std: st.std, black: black / n, fine: window.E.fineContrast(d), step4: window.E.fineContrast(d, [0, 0, 1, 1], 4) } })()`)
        const key = `${id}-${s.n}-${mode}${EV ? `-ev${EV}` : ''}`
        ctx.png(`set-${key}`, r.url)
        delete r.url
        out[key] = r
        console.log(key, JSON.stringify(r, rnd))
      }
    }
    out[id] = row
  }
  ctx.json(`set${EV ? `-ev${EV}` : ''}`, out)
}
