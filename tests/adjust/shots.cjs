// 조정 탭 확인: 1600 · 1200 · 375 에서 구역을 모두 펴 찍는다.
//   npx vite --config tests/adjust/vite.config.ts &
//   node tests/adjust/shots.cjs            (주소를 바꾸려면 ADJUST_URL=…)
// 결과: tests/out/adjust/*.png + 콘솔 오류
const path = require('node:path')
const fs = require('node:fs')
const { chromium } = require('playwright')

const URL = process.env.ADJUST_URL || 'http://localhost:5207/'
const OUT = path.join(__dirname, '..', 'out', 'adjust')
const SCENE = path.join(__dirname, '..', 'assets', 'scene.jpg')
const SIZES = [
  { name: '1600', width: 1600, height: 900 },
  { name: '1200', width: 1200, height: 800 },
  { name: '375', width: 375, height: 740, mobile: true },
]
const SECTIONS = ['adj-wb', 'adj-light', 'adj-curve', 'adj-color', 'adj-hsl', 'adj-grading', 'adj-mono', 'adj-texture', 'adj-detail', 'adj-effects']

async function open(page, lang) {
  await page.goto(URL)
  await page.waitForFunction(() => window.__editor)
  await page.evaluate((lang) => {
    indexedDB.deleteDatabase('hyeonsangsil')
    localStorage.clear()
    if (lang) localStorage.setItem('__lang', lang)
  }, lang)
  await page.reload()
  await page.waitForSelector('.empty')
  const buf = fs.readFileSync(SCENE)
  await page.evaluate(async (b64) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    await window.__editor.getState().openFiles([new File([bin], 'scene.jpg', { type: 'image/jpeg', lastModified: 1000 })])
  }, buf.toString('base64'))
  await page.waitForFunction(() => {
    const s = window.__editor.getState()
    return s.shownId !== null && s.shownId === s.currentId && s.current()?.status === 'ready' && s.current()?.stats
  })
  await page.evaluate((ids) => {
    const s = window.__editor.getState()
    s.setTab('adjust')
    for (const id of ids) s.setCollapsed(id, false)
  }, SECTIONS)
  await page.waitForTimeout(300)
}

async function run() {
  fs.mkdirSync(OUT, { recursive: true })
  const browser = await chromium.launch()
  const warm = await browser.newPage()
  await warm.goto(URL)
  await warm.waitForFunction(() => window.__editor)
  await warm.waitForTimeout(2500)
  await warm.close()
  const report = []
  for (const size of SIZES) {
    const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.mobile ? 2 : 1, hasTouch: !!size.mobile })
    const page = await ctx.newPage()
    const errors = []
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    page.on('pageerror', (e) => errors.push(String(e)))
    await open(page)
    // 몇 군데 값을 넣어 바뀜 점 · 곡선 · 바퀴가 보이게
    await page.evaluate(() => {
      const s = window.__editor.getState()
      s.setValue('light.exposure', 0.35)
      s.setValue('curve.rgb', [[0, 0], [0.25, 0.2], [0.72, 0.8], [1, 1]])
      s.setValue('hsl.sat.5', 30)
      s.setValue('grading.shadows', { h: 220, s: 35, l: 0 })
      s.setValue('grading.highlights', { h: 40, s: 25, l: 5 })
      s.setValue('effects.grain', 20)
      s.commit('시험')
    })
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(OUT, `${size.name}-0-top.png`) })
    for (const id of SECTIONS) {
      const sec = page.locator('.adjust > .section').nth(SECTIONS.indexOf(id))
      await sec.scrollIntoViewIfNeeded()
      await sec.screenshot({ path: path.join(OUT, `${size.name}-${id}.png`) })
    }
    // 한 구역씩 화면 전체로도(좁은 화면 배치 확인)
    for (const id of ['adj-curve', 'adj-grading']) {
      await page.evaluate((i) => document.querySelectorAll('.adjust > .section')[i].scrollIntoView({ block: 'start' }), SECTIONS.indexOf(id))
      await page.waitForTimeout(150)
      await page.screenshot({ path: path.join(OUT, `${size.name}-page-${id}.png`) })
    }
    // 영어: 긴 글이 잘리지 않는지
    await page.evaluate(async () => (await import('/src/ui/i18n.ts')).setLang('en'))
    await page.waitForTimeout(300)
    for (const id of SECTIONS) {
      const sec = page.locator('.adjust > .section').nth(SECTIONS.indexOf(id))
      await sec.scrollIntoViewIfNeeded()
      await sec.screenshot({ path: path.join(OUT, `${size.name}-en-${id}.png`) })
    }
    const clipped = await page.evaluate(() =>
      [...document.querySelectorAll('.adjust .slider-label, .adjust .tab-label, .adjust .btn-label, .adjust .adj-row-label, .adjust .section-title')]
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.textContent),
    )
    await page.evaluate(async () => (await import('/src/ui/i18n.ts')).setLang('ko'))
    await page.waitForTimeout(200)
    const clippedKo = await page.evaluate(() =>
      [...document.querySelectorAll('.adjust .slider-label, .adjust .tab-label, .adjust .btn-label, .adjust .adj-row-label, .adjust .section-title')]
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.textContent),
    )
    const overflow = await page.evaluate(() => {
      const body = document.querySelector('.panel-body')
      return { scrollW: body.scrollWidth, clientW: body.clientWidth, docW: document.documentElement.scrollWidth, winW: window.innerWidth }
    })
    report.push({ size: size.name, errors, overflow, clipped, clippedKo })
    await ctx.close()
  }
  await browser.close()
  console.log(JSON.stringify(report, null, 1))
}

run().catch((e) => {
  console.error(e)
  process.exit(1)
})
