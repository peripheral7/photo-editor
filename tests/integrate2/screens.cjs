// 화면 모음: 1600 · 1200 · 375 × 한 · 영 — 탭 · 구역 · 대화창을 찍고 넘침 · 잘린 글을 잰다
//   node tests/integrate2/screens.cjs [scene|nef]
const L = require('./lib.cjs')
const { check } = L

const URL = process.env.INT_URL || 'http://localhost:5295/'
const which = process.argv[2] === 'nef' ? 'nef' : 'scene'
const TABS = ['auto', 'looks', 'adjust', 'crop', 'mask']

;(async () => {
  let allErrors = []
  let allOutside = []
  for (const width of [1600, 1200, 375]) {
    for (const lang of ['ko', 'en']) {
      const narrow = width <= 760
      const tag = `scr-${which}-${width}-${lang}`
      const { browser, page, errors, outside } = await L.boot(URL, { width, height: narrow ? 780 : 1000, touch: narrow })
      const lay = async (where) => {
        const l = await L.layout(page)
        check(`${tag} ${where}`, l.scrollW <= l.clientW && l.clipped.length === 0, `${l.scrollW}/${l.clientW}${l.clipped.length ? ' 잘린 글: ' + l.clipped.join(' , ') : ''}`)
      }
      try {
        if (lang === 'en') {
          if (narrow) {
            await page.locator('.topbar .icon-btn.narrow-only').click()
            await page.locator('.menu-item', { hasText: 'English' }).click()
          } else await page.locator('.topbar-right .btn.wide-only').click()
          await page.waitForTimeout(200)
        }
        await L.shot(page, `${tag}-00-empty`)
        await lay('빈 화면')
        await L.openFiles(page, [L.FILES[which]])
        for (const tab of TABS) {
          await page.evaluate((t) => window.__editor.getState().setTab(t), tab)
          await page.waitForTimeout(tab === 'auto' || tab === 'looks' ? 1300 : 500)
          if (tab === 'mask') {
            await page.evaluate(() => window.__editor.getState().addMask('linear'))
            await page.waitForTimeout(300)
          }
          await L.shot(page, `${tag}-tab-${tab}`)
          await lay(`탭 ${tab}`)
          if (tab === 'adjust') {
            // 접힌 구역을 모두 펴고 내려가며 찍는다
            const n = await page.locator('.section[data-collapsed] .section-toggle').count()
            for (let i = 0; i < n; i++) await page.locator('.section[data-collapsed] .section-toggle').first().click()
            await page.waitForTimeout(300)
            const total = await page.locator('.panel-body').evaluate((e) => e.scrollHeight - e.clientHeight)
            const step = await page.locator('.panel-body').evaluate((e) => Math.max(120, e.clientHeight - 40))
            let k = 0
            for (let y = 0; y <= total + step - 1 && k < 14; y += step, k++) {
              await page.locator('.panel-body').evaluate((e, y) => (e.scrollTop = y), y)
              await page.waitForTimeout(120)
              await L.shot(page, `${tag}-adjust-${String(k).padStart(2, '0')}`, narrow ? '.panel' : '.panel')
            }
            await lay('조정 구역 전부')
            await page.locator('.panel-body').evaluate((e) => (e.scrollTop = 0))
          }
        }
        await page.evaluate(() => window.__editor.getState().setTab('adjust'))
        for (const dlg of ['export', 'presets', 'shortcuts']) {
          await page.evaluate((d) => window.__editor.getState().openDialog(d), dlg)
          await page.waitForSelector('dialog[open]')
          await page.waitForTimeout(dlg === 'export' ? 2200 : 500)
          await L.shot(page, `${tag}-dlg-${dlg}`)
          await lay(`대화창 ${dlg}`)
          if (dlg === 'shortcuts') {
            // 대화창 위 알림이 보이고 눌리는가
            await page.evaluate(() => {
              window.__toastRan = false
              window.__editor.getState().toast('알림 확인', 'ok', { label: 'OK', run: () => (window.__toastRan = true) })
            })
            await page.waitForTimeout(250)
            await L.shot(page, `${tag}-dlg-toast`)
            const clicked = await page.locator('.toast-action').click({ timeout: 3000 }).then(() => true, () => false)
            const ran = await page.evaluate(() => window.__toastRan)
            check(`${tag} 대화창 위 알림 단추가 눌림`, clicked && ran)
          }
          await page.keyboard.press('Escape')
          await page.waitForTimeout(250)
          if ((await page.locator('dialog[open]').count()) > 0) await page.evaluate(() => window.__editor.getState().closeDialog())
        }
      } catch (err) {
        check(`${tag} 멈춤`, false, String(err && err.stack ? err.stack : err).slice(0, 600))
        await L.shot(page, `${tag}-99-stopped`).catch(() => {})
      }
      allErrors = allErrors.concat(errors.map((e) => `${tag} ${e}`))
      allOutside = allOutside.concat(outside)
      await browser.close()
    }
  }
  const ok = L.summary(allErrors, allOutside)
  process.exit(ok ? 0 : 1)
})()
