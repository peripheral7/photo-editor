// 실사진(6.NEF)에서 「메우기」만 빠르게: boxes.json 5 · 10 · 12번 → 내보내기 조각
//   node tests/redact/real.cjs [6]
const path = require('node:path')
const fs = require('node:fs')
const { T, OUT, inject, openRedact, settled, exportShot, saveCrop, state } = require('./lib.cjs')
const L = require('../integrate/lib.cjs')
const name = process.argv[2] || '6'
const BOXES = JSON.parse(fs.readFileSync(process.env.REDACT_BOXES || 'tests/assets/big/boxes.json', 'utf8'))

;(async () => {
  T.FILES[name] = path.join(T.ASSETS, 'big', 'set', `${name}.NEF`)
  const { browser, page, errors } = await T.start(1600, name)
  try {
    await inject(page)
    await exportShot(page, 'base')
    await openRedact(page)
    const size = await page.evaluate(() => {
      const d = window.__editor.getState().current()
      return { w: d.width, h: d.height }
    })
    const boxes = [5, 10, 12].map((n) => BOXES.find((b) => b.n === n).box).map((b) => ({ x: b[0] / 2000, y: b[1] / ((2000 * size.h) / size.w), w: (b[2] - b[0]) / 2000, h: (b[3] - b[1]) / ((2000 * size.h) / size.w) }))
    const t0 = Date.now()
    await page.evaluate((boxes) => {
      for (const b of boxes) window.__rd.redact.add(b)
    }, boxes)
    await settled(page)
    console.log(`메우기 3곳 ${Date.now() - t0}ms`)
    await page.screenshot({ path: path.join(OUT, `${name}-1600-fill.png`) })
    const t = await exportShot(page, 'fill')
    console.log(`내보내기 ${Math.round(t.ms)}ms ${t.w}×${t.h}`)
    for (let i = 0; i < boxes.length; i++) for (const k of ['base', 'fill']) await saveCrop(page, k, boxes[i], path.join(OUT, `${name}-box${[5, 10, 12][i]}-${k}.png`), 1.0, 160)
    console.log((await state(page)).toasts, errors.slice(0, 3))
  } finally {
    await browser.close()
  }
})()
