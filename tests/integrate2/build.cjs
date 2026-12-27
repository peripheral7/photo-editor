// 빌드 결과 확인(vite preview): NEF 열기 → 자동 → 내보내기. 시험용 창구(window.__editor)가 없어 화면만으로 본다.
//   npx vite preview --port 5296 --strictPort  →  node tests/integrate2/build.cjs
const path = require('node:path')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const L = require('./lib.cjs')
const { check } = L
const URL = process.env.INT_URL || 'http://localhost:5296/'
const DL = path.join(L.OUT, 'files')

;(async () => {
  fs.mkdirSync(DL, { recursive: true })
  const { browser, page, errors, outside } = await L.boot(URL, { width: 1600, height: 1000 })
  try {
    check('빌드에는 시험용 창구가 없음', await page.evaluate(() => typeof window.__editor === 'undefined'))
    const t0 = Date.now()
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.empty .btn').first().click()])
    await chooser.setFiles([L.FILES.nef])
    await page.waitForSelector('.auto-card:not([disabled])', { timeout: 180000 })
    await page.waitForFunction(() => /6016/.test(document.querySelector('.panel-meta')?.textContent || ''), null, { timeout: 180000 })
    check('NEF 열림', true, `${((Date.now() - t0) / 1000).toFixed(1)}초 · ${(await page.locator('.panel-meta').innerText()).trim()}`)
    await page.waitForTimeout(1500)
    await L.shot(page, 'build-01-open')
    const pressed0 = await page.locator('.auto-card[aria-pressed="true"]').count()
    check('열기만 해서는 자동이 걸리지 않음', pressed0 === 0)
    await page.locator('.auto-card', { hasText: '균형' }).click()
    await page.waitForTimeout(1200)
    check('자동 「균형」 걸림', (await page.locator('.auto-card[aria-pressed="true"]').innerText()).includes('균형'))
    await L.shot(page, 'build-02-auto')
    await page.locator('.topbar-export').click()
    await page.waitForSelector('dialog[open] .xp')
    await page.locator('dialog[open] .xp-fav-pick', { hasText: '긴 변 1920' }).click()
    await page.waitForTimeout(2500)
    await L.shot(page, 'build-03-export')
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 300000 }), page.locator('.dialog-foot .btn[data-variant="primary"]').click()])
    const file = path.join(DL, `build-${download.suggestedFilename()}`)
    await download.saveAs(file)
    const i = JSON.parse(execFileSync('python3', [path.join(L.ROOT, 'tests', 'export', 'inspect.py'), 'info', file], { encoding: 'utf8' }))[0]
    check('내보낸 파일: JPEG 긴 변 1920 · EXIF', i.format === 'JPEG' && Math.max(i.width, i.height) === 1920 && i.exifBytes > 0 && !!i.exif.Model, `${download.suggestedFilename()} ${i.width}×${i.height} ${i.exif.Model} ISO ${i.sub.ISO} 평균 ${i.mean}`)
  } catch (err) {
    check('멈춤', false, String(err && err.stack ? err.stack : err).slice(0, 700))
    await L.shot(page, 'build-99-stopped').catch(() => {})
  }
  const ok = L.summary(errors, outside)
  await browser.close()
  process.exit(ok ? 0 : 1)
})()
