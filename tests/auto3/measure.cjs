// 실사진에서 컨셉별 자동 값과 결과 밝기를 잰다(결과는 tests/out/auto3/, git 제외)
//   node tests/auto3/measure.cjs <이름표> [sheet]
const path = require('node:path')
const fs = require('node:fs')
const L = require('../integrate2/lib.cjs')

const URL = 'http://localhost:5341/'
const OUT = path.join(L.ROOT, 'tests', 'out', 'auto3')
const BIG = path.join(L.ASSETS, 'big')
const FILES = ['MCG_4583.NEF', 'set/1.NEF', 'set/2.NEF', 'set/3.NEF', 'set/4.NEF', 'set/5.NEF', 'set/6.NEF']
const SHEET = ['MCG_4583.NEF', 'set/5.NEF', 'set/6.NEF']
const label = process.argv[2] || 'now'
const wantSheet = process.argv[3] === 'sheet'

;(async () => {
  fs.mkdirSync(path.join(OUT, label), { recursive: true })
  const { browser, page, errors } = await L.boot(URL, { width: 1600, height: 1000 })
  const all = {}
  for (const f of FILES) {
    await L.openFiles(page, [path.join(BIG, f)])
    const r = await page.evaluate(
      async ({ thumbs }) => {
        const m = await import('/src/state/modules.ts')
        const ed = window.__editor.getState
        const d0 = ed().current()
        const rr = ed().getRenderer()
        const lumOf = (im) => {
          const a = im.data
          const lum = []
          for (let i = 0; i < a.length; i += 4) lum.push(0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2])
          lum.sort((x, y) => x - y)
          const n = lum.length
          return [0.05, 0.5, 0.95].map((q) => +lum[Math.floor(n * q)].toFixed(1))
        }
        const render = (edge) => rr.renderThumb(m.resolveParams(ed().exportParams(), { linearSource: d0.linearSource }), edge)
        const png = (im) => {
          const c = document.createElement('canvas')
          c.width = im.width
          c.height = im.height
          c.getContext('2d').putImageData(im, 0, 0)
          return c.toDataURL('image/jpeg', 0.9)
        }
        const out = { scores: d0.stats.scores, flags: d0.stats.flags, pct: d0.stats.pct, iso: d0.meta && d0.meta.iso, concepts: {}, shots: {} }
        out.base = lumOf(render(256))
        if (thumbs) out.shots.base = png(render(420))
        for (const c of m.AUTO_CONCEPTS) {
          ed().applyAuto(c.id, 100)
          const p = ed().current().params
          out.concepts[c.id] = { light: p.light, wb: p.wb, dehaze: p.presence.dehaze, noise: p.detail.noise, lum: lumOf(render(256)) }
          if (thumbs) out.shots[c.id] = png(render(420))
          ed().applyAuto(null)
        }
        out.suggest = m.suggestConcept(d0.stats)
        return out
      },
      { thumbs: wantSheet && SHEET.includes(f) },
    )
    const key = f.replace('set/', '').replace('.NEF', '')
    for (const [id, url] of Object.entries(r.shots)) fs.writeFileSync(path.join(OUT, label, `${key}-${id}.jpg`), Buffer.from(url.split(',')[1], 'base64'))
    delete r.shots
    all[key] = r
    const b = r.concepts.balanced
    console.log(key, 'base', r.base.join('/'), '균형', JSON.stringify(b.light), b.lum.join('/'), 'night', r.scores.night.toFixed(2), 'lowKey', r.scores.lowKey.toFixed(2), 'under', r.scores.under.toFixed(2))
  }
  fs.writeFileSync(path.join(OUT, `${label}.json`), JSON.stringify(all, null, 1))
  if (errors.length) console.log('ERR', errors.slice(0, 5))
  await browser.close()
})()
