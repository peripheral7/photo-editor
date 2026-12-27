// 내보내기 · 프리셋 창 모습: 1600 · 1200 · 375 × 한 · 영
//   npx vite --config tests/export/vite.config.ts &
//   node tests/export/shots.cjs
// 결과: tests/out/export/shots/*.png + 넘침 수치
const path = require('node:path')
const fs = require('node:fs')
const { chromium } = require('playwright')

const URL = process.env.EXPORT_URL || 'http://localhost:5197/'
const ROOT = path.join(__dirname, '..', '..')
const OUT = path.join(ROOT, 'tests', 'out', 'export', 'shots')
const SCENE = path.join(ROOT, 'tests', 'assets', 'scene.jpg')
const EXIF_JPG = path.join(ROOT, 'tests', 'decode', 'assets', 'exif.jpg')
const KEY = 'hyeonsangsil.export'
const BASE = { format: 'jpeg', quality: 90, sizeMode: 'original', percent: 50, absKind: 'long', absPixels: 1920, megapixels: 12, fixedW: 1080, fixedH: 1350, fit: 'cover', padColor: '#ffffff', upscale: false, suffix: '-edit', keepExif: true }
const SIZES = [
  { name: '1600', width: 1600, height: 900 },
  { name: '1200', width: 1200, height: 800 },
  { name: '375', width: 375, height: 740, mobile: true },
]
const VIEWS = [
  ['fixed-contain', { sizeMode: 'fixed', fixedW: 1080, fixedH: 1350, fit: 'contain', upscale: true }],
  ['fixed-cover', { sizeMode: 'fixed', fixedW: 1080, fixedH: 1080, fit: 'cover' }],
  ['percent', { sizeMode: 'percent', percent: 50, format: 'webp', quality: 80 }],
  ['absolute', { sizeMode: 'absolute', absKind: 'long', absPixels: 3000, format: 'png' }],
]

async function run() {
  fs.mkdirSync(OUT, { recursive: true })
  const browser = await chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } })
  const warm = await browser.newPage()
  await warm.goto(URL)
  await warm.waitForFunction(() => window.__editor, null, { timeout: 60000 })
  await warm.waitForTimeout(2500)
  await warm.close()
  const report = []
  for (const size of SIZES)
    for (const lang of ['ko', 'en']) {
      const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.mobile ? 2 : 1, hasTouch: !!size.mobile })
      const page = await ctx.newPage()
      const errors = []
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
      page.on('pageerror', (e) => errors.push(String(e)))
      await page.goto(URL)
      await page.waitForSelector('.empty')
      await page.evaluate((lang) => {
        indexedDB.deleteDatabase('hyeonsangsil')
        localStorage.clear()
        localStorage.setItem('hyeonsangsil.prefs', JSON.stringify({ lang }))
      }, lang)
      await page.reload()
      await page.waitForSelector('.empty')
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.empty .btn').first().click()])
      await chooser.setFiles([SCENE, EXIF_JPG])
      await page.waitForFunction(() => {
        const s = window.__editor.getState()
        const d = s.current()
        return d && s.shownId === s.currentId && d.status === 'ready' && d.stats
      })
      const shot = (name) => page.screenshot({ path: path.join(OUT, `${size.name}-${lang}-${name}.png`) })
      // 넘침: 창 안에서 가로로 삐져나온 것 · 가로 스크롤
      const overflow = (root) =>
        page.evaluate((root) => {
          const dlg = document.querySelector('dialog[open]')
          const box = dlg.getBoundingClientRect()
          const bad = []
          for (const el of dlg.querySelectorAll(`${root} *, .dialog-foot *`)) {
            const r = el.getBoundingClientRect()
            if (r.width === 0 || r.height === 0) continue
            if (r.right > box.right + 0.5 || r.left < box.left - 0.5) bad.push(`${el.className || el.tagName}:${Math.round(r.left)}-${Math.round(r.right)}`)
          }
          const body = dlg.querySelector('.dialog-body')
          return { dialog: [Math.round(box.width), Math.round(box.height)], out: bad.slice(0, 4), hscroll: body.scrollWidth > body.clientWidth + 1, inView: box.left >= 0 && box.right <= window.innerWidth + 0.5 && box.bottom <= window.innerHeight + 0.5 }
        }, root)

      for (const [name, patch] of size.name === '1200' ? VIEWS.slice(0, 1) : VIEWS) {
        await page.evaluate(([key, last]) => localStorage.setItem(key, JSON.stringify({ last })), [KEY, { ...BASE, ...patch }])
        await page.evaluate(() => window.__editor.getState().openDialog('export'))
        await page.waitForSelector('.xp')
        await page.waitForFunction(() => document.querySelector('.xp-preview img') && !document.querySelector('.xp-preview[data-pending]'), null, { timeout: 30000 }).catch(() => null)
        await shot(`export-${name}`)
        const o = await overflow('.xp')
        report.push({ view: `${size.name}-${lang}-export-${name}`, ...o, errors: errors.length })
        if (size.mobile && name === 'fixed-contain') {
          await page.evaluate(() => document.querySelector('.dialog-body').scrollTo(0, 99999))
          await page.waitForTimeout(100)
          await shot(`export-${name}-bottom`)
        }
        await page.keyboard.press('Escape')
        await page.waitForSelector('.xp', { state: 'detached' })
      }

      // 프리셋 둘 + 창
      await page.evaluate(() => {
        const s = window.__editor.getState()
        s.setValue('light.exposure', 0.6)
        s.setValue('presence.vibrance', 40, { commit: true })
        s.savePreset('따뜻한 저녁 · 긴 이름도 줄임표로 잘리는지 보는 프리셋')
        s.setValue('mono.on', true, { commit: true })
        s.savePreset('흑백', { geometry: true, masks: true })
        s.openDialog('presets')
      })
      await page.waitForSelector('.pz')
      await page.waitForTimeout(300)
      await shot('presets')
      report.push({ view: `${size.name}-${lang}-presets`, ...(await overflow('.pz')), errors: errors.length })
      await page.locator('.pz-item').first().locator('[aria-haspopup="menu"]').click()
      await page.waitForTimeout(150)
      await shot('presets-menu')
      await ctx.close()
    }
  await browser.close()
  for (const r of report) console.log(`${r.out.length === 0 && !r.hscroll && r.inView && r.errors === 0 ? 'ok  ' : 'FAIL'} ${r.view} — 창 ${r.dialog.join('×')}${r.out.length ? ` 삐져나옴 ${r.out.join(', ')}` : ''}${r.hscroll ? ' 가로 스크롤' : ''}${r.inView ? '' : ' 화면 밖'}${r.errors ? ` 콘솔 오류 ${r.errors}` : ''}`)
  if (report.some((r) => r.out.length || r.hscroll || !r.inView || r.errors)) process.exitCode = 1
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
