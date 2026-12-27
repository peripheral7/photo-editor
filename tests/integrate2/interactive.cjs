// 슬라이더를 끄는 동안만 렌더러가 가벼운 모드인가(놓으면 제 해상도)
//   node tests/integrate2/interactive.cjs [scene|nef]
const L = require('./lib.cjs')
const { check } = L
const URL = process.env.INT_URL || 'http://localhost:5295/'
const which = process.argv[2] === 'scene' ? 'scene' : 'nef'

;(async () => {
  const { browser, page, errors, outside } = await L.boot(URL, { width: 1600, height: 1000 })
  try {
    await L.openFiles(page, [L.FILES[which]])
    await page.evaluate(() => {
      const s = window.__editor.getState()
      s.setTab('adjust')
      s.zoomTo(1)
      const r = s.getRenderer()
      window.__calls = []
      const orig = r.setInteractive.bind(r)
      r.setInteractive = (on) => {
        window.__calls.push(on)
        orig(on)
      }
    })
    await page.waitForTimeout(1500)
    const range = page.locator('.section', { has: page.locator('.section-title', { hasText: /^빛$/ }) }).locator('.slider-range').first()
    const b = await range.boundingBox()
    const y = b.y + b.height / 2
    await page.mouse.move(b.x + b.width * 0.5, y)
    await page.mouse.down()
    const t0 = Date.now()
    for (let i = 1; i <= 12; i++) {
      await page.mouse.move(b.x + b.width * (0.5 + i * 0.01), y)
      await page.waitForTimeout(60)
    }
    const during = await page.evaluate(() => ({ calls: window.__calls.slice(), dirty: window.__editor.getState().current().dirty }))
    await page.mouse.up()
    await page.waitForTimeout(900)
    const after = await page.evaluate(() => ({ calls: window.__calls.slice(), dirty: window.__editor.getState().current().dirty, exposure: window.__editor.getState().current().params.light.exposure }))
    check('끄는 동안 가벼운 모드', during.dirty === true && during.calls.length > 0 && during.calls[during.calls.length - 1] === true, `부른 횟수 ${during.calls.length}, 끌기 ${Date.now() - t0}ms`)
    check('놓으면 제 해상도', after.dirty === false && after.calls[after.calls.length - 1] === false && after.exposure > 0, `마지막 ${after.calls.slice(-3).join(',')} 노출 ${after.exposure}`)
  } catch (err) {
    check('멈춤', false, String(err && err.stack ? err.stack : err).slice(0, 600))
  }
  const ok = L.summary(errors, outside)
  await browser.close()
  process.exit(ok ? 0 : 1)
})()
