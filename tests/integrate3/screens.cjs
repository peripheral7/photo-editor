// 3차 화면 모음: 1600 · 1200 · 375 × 한 · 영 — 자동 체크 · 자르기 탭(슬라이더 · 자동 · 기준선) · 효과(그레인) · 내보내기(위치 정보) · 고지 링크
//   node tests/integrate3/screens.cjs
const path = require('node:path')
const fs = require('node:fs')
const L = require('../integrate2/lib.cjs')
const { check } = L
const URL = process.env.INT3_URL || 'http://localhost:5313/'
const OUT = path.join(L.ROOT, 'tests', 'out', 'integrate3', 'screens')
const SIZES = [{ name: '1600', width: 1600, height: 1000 }, { name: '1200', width: 1200, height: 800 }, { name: '375', width: 375, height: 760, touch: true }]

;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  let bad = 0
  for (const size of SIZES) {
    for (const lang of ['ko', 'en']) {
      const tag = `${size.name}-${lang}`
      const KO = lang === 'ko'
      const { browser, page, errors } = await L.boot(URL, { width: size.width, height: size.height, lang, touch: !!size.touch })
      const shot = async (name) => {
        await page.waitForTimeout(250)
        await page.screenshot({ path: path.join(OUT, `${tag}-${name}.png`) })
        const lay = await L.layout(page)
        check(`${tag} ${name}: 넘침 · 잘린 글 없음`, lay.scrollW <= lay.clientW + 1 && lay.clipped.length === 0, `${lay.scrollW}/${lay.clientW} ${lay.clipped.join(' ; ')}`)
      }
      try {
        check(`${tag} 언어`, (await page.locator('html').getAttribute('lang')) === lang)
        await shot('00-empty')
        await L.openFiles(page, [L.FILES.scene])
        await page.locator('#panel-tab-auto').click()
        await page.locator('.auto-toggle input').check()
        await shot('01-auto-check')
        await page.locator('#panel-tab-crop').click()
        await page.waitForTimeout(300)
        await page.evaluate(async () => { const c = await import('/src/ui/overlays/cropSession.ts'); c.setTilt({ straighten: 3.2, vertical: 6, horizontal: -4 }); c.commitCrop('perspective') })
        await shot('02-crop')
        await page.locator('.crop-panel .btn', { hasText: KO ? '기준선으로 맞추기' : 'Align with guides' }).click()
        await page.evaluate(async () => {
          const g = await import('/src/ui/overlays/guideSession.ts')
          g.addGuide({ x0: 0.2, y0: 0.25, x1: 0.23, y1: 0.7, kind: 'v' })
          g.addGuide({ x0: 0.75, y0: 0.2, x1: 0.71, y1: 0.72, kind: 'v' })
          g.addGuide({ x0: 0.33, y0: 0.45, x1: 0.9, y1: 0.47, kind: 'h' })
          g.applyGuides()
        })
        await page.locator('.crop-guides').scrollIntoViewIfNeeded()
        await shot('03-crop-guides')
        await page.locator('.crop-panel .btn', { hasText: KO ? /^적용$/ : /^Apply$/ }).click()
        await page.locator('#panel-tab-adjust').click()
        await page.evaluate(() => { const s = window.__editor.getState(); s.setValue('effects.grain', 30); s.setValue('effects.grainColor', true, { commit: true }) })
        const sec = page.locator('.section', { has: page.locator('.section-title', { hasText: KO ? '효과' : 'Effects' }) }).last()
        await sec.scrollIntoViewIfNeeded()
        await shot('04-effects-grain')
        await page.locator('#panel-tab-looks').click()
        await page.locator('.grain-row').scrollIntoViewIfNeeded()
        await shot('05-looks-grain-row')
        await page.locator('.topbar-export').click()
        await page.waitForSelector('dialog[open] .xp')
        await page.waitForTimeout(800)
        await page.locator('dialog[open] .xf-check', { hasText: KO ? '위치 정보 빼기' : 'location' }).first().scrollIntoViewIfNeeded()
        await shot('06-export-gps')
        await page.keyboard.press('Escape')
        await page.waitForTimeout(300)
        await page.evaluate(() => window.__editor.getState().openDialog('shortcuts'))
        await page.waitForSelector('dialog[open] .keys')
        await page.locator('dialog[open] .empty-link').scrollIntoViewIfNeeded()
        check(`${tag} 고지 링크`, (await page.locator('dialog[open] .empty-link').getAttribute('href')).endsWith('licenses.txt'))
        await shot('07-shortcuts-licenses')
      } catch (e) {
        check(`${tag} 끝까지`, false, String(e).slice(0, 300))
        await page.screenshot({ path: path.join(OUT, `${tag}-error.png`) }).catch(() => {})
      }
      check(`${tag} 콘솔 오류 없음`, errors.length === 0, errors.slice(0, 2).join(' | ').slice(0, 300))
      await browser.close()
    }
  }
  bad = L.results.filter((r) => !r.ok).length
  console.log(`\n${L.results.length - bad}/${L.results.length} 통과`)
  process.exit(bad ? 1 : 0)
})()
