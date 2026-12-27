// 가리기 화면: 1600 · 375 × 한 · 영 (표시만 · 가린 모습 · 모델 안내)
//   node tests/redact/shots.cjs
const path = require('node:path')
const { T, OUT, inject, openRedact, settled } = require('./lib.cjs')
const L = require('../integrate/lib.cjs')

;(async () => {
  for (const width of [1600, 375]) {
    for (const lang of ['ko', 'en']) {
      const { browser, page, errors } = await T.start(width, 'scene')
      try {
        if (lang === 'en') {
          await page.evaluate(() => localStorage.setItem('hyeonsangsil.prefs', JSON.stringify({ lang: 'en' })))
          await page.reload()
          await page.waitForSelector('.empty, .viewport')
          await L.openFiles(page, [T.FILES.scene])
        }
        await inject(page)
        await openRedact(page)
        await page.evaluate(() => {
          const r = window.__rd.redact
          r.add({ x: 0.655, y: 0.845, w: 0.1, h: 0.105 })
          r.add({ x: 0.2, y: 0.3, w: 0.15, h: 0.1 })
          r.setMode('mosaic')
          r.add({ x: 0.72, y: 0.15, w: 0.12, h: 0.14 })
          r.setDrawing(false)
        })
        await settled(page)
        await page.screenshot({ path: path.join(OUT, `shot-${width}-${lang}-covered.png`) })
        await page.evaluate(() => window.__rd.redact.setMarksOnly(true))
        await settled(page)
        await page.screenshot({ path: path.join(OUT, `shot-${width}-${lang}-marks.png`) })
        await page.evaluate(() => {
          window.__rd.redact.setMarksOnly(false)
          window.__rd.redact.setMode('model')
        })
        await settled(page)
        await page.waitForSelector('.redact-model .btn')
        if (width === 375) await page.locator('.redact-model').scrollIntoViewIfNeeded()
        await page.screenshot({ path: path.join(OUT, `shot-${width}-${lang}-model.png`) })
        // 넘침: 패널 안 요소가 패널보다 넓지 않은가
        const over = await page.evaluate(() => {
          const p = document.querySelector('.panel-body').getBoundingClientRect()
          return [...document.querySelectorAll('.redact-panel *, .mask-sub *')].filter((el) => el.getBoundingClientRect().right > p.right + 0.5 || el.getBoundingClientRect().left < p.left - 0.5).length
        })
        const clipped = await page.evaluate(() => [...document.querySelectorAll('.redact-panel .tab, .mask-sub .tab')].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent))
        L.check(`${width} ${lang}: 패널 밖으로 넘치는 것 없음 · 잘린 글 없음`, over === 0 && clipped.length === 0, `넘침 ${over} · 잘림 ${clipped.join(',')}`)
        L.check(`${width} ${lang}: 콘솔 오류 없음`, errors.length === 0, errors.slice(0, 2).join(' | '))
      } finally {
        await browser.close()
      }
    }
  }
  process.exit(L.results.some((r) => !r.ok) ? 1 : 0)
})()
