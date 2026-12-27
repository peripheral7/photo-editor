// 화면 뼈대 확인: 1600 · 1200 · 375 에서 빈 화면 → 사진 열기 → 탭 · 대화창을 찍는다.
//   PHOTO_VITE_CACHE=node_modules/.vite-shell npx vite --port 5193 &
//   node tests/shell/shots.cjs            (주소를 바꾸려면 SHELL_URL=…)
// 결과: tests/out/shell/*.png + 콘솔 오류 · 배치 수치
const path = require('node:path')
const fs = require('node:fs')
const { chromium } = require('playwright')

const URL = process.env.SHELL_URL || 'http://localhost:5193/'
const OUT = path.join(__dirname, '..', 'out', 'shell')
const SCENE = path.join(__dirname, '..', 'assets', 'scene.jpg')
const SIZES = [
  { name: '1600', width: 1600, height: 900 },
  { name: '1200', width: 1200, height: 800 },
  { name: '375', width: 375, height: 740, mobile: true },
]

async function run() {
  fs.mkdirSync(OUT, { recursive: true })
  const browser = await chromium.launch()
  const report = []
  // 개발 서버가 처음 묶음을 만들며 새로 고칠 수 있어 한 번 데운다
  const warm = await browser.newPage()
  await warm.goto(URL)
  await warm.waitForFunction(() => window.__editor)
  await warm.waitForTimeout(2500)
  await warm.close()
  for (const size of SIZES) {
    const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.mobile ? 2 : 1, hasTouch: !!size.mobile })
    const page = await ctx.newPage()
    const errors = []
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    page.on('pageerror', (e) => errors.push(String(e)))
    const shot = (name) => page.screenshot({ path: path.join(OUT, `${size.name}-${name}.png`) })

    await page.goto(URL)
    await page.waitForSelector('.empty')
    await shot('1-empty')

    // 사진 두 장(같은 그림, 이름만 다르게) 열기
    const buf = fs.readFileSync(SCENE)
    await page.evaluate(async (b64) => {
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
      const files = ['scene.jpg', 'second.jpg'].map((n, i) => new File([bin], n, { type: 'image/jpeg', lastModified: 1000 + i }))
      await window.__editor.getState().openFiles(files)
    }, buf.toString('base64'))
    await page.waitForFunction(() => {
      const s = window.__editor.getState()
      return s.shownId !== null && s.shownId === s.currentId && s.current()?.status === 'ready'
    })
    await page.waitForTimeout(600)
    await shot('2-auto')

    const layout = await page.evaluate(() => {
      const box = (sel) => {
        const el = document.querySelector(sel)
        if (!el) return null
        const r = el.getBoundingClientRect()
        return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]
      }
      const s = window.__editor.getState()
      return {
        tab: s.tab,
        topbar: box('.topbar'),
        viewport: box('.viewport'),
        panel: box('.panel'),
        tabs: box('.panel-tabs'),
        strip: box('.strip'),
        scrollW: document.documentElement.scrollWidth,
        scrollH: document.documentElement.scrollHeight,
        view: s.viewTransform(),
        out: s.outSize(),
        stats: s.current()?.stats ? 'ok' : 'none',
        histogram: s.histogram ? s.histogram.total : 0,
      }
    })

    for (const tab of ['looks', 'adjust', 'crop', 'mask']) {
      await page.evaluate((id) => window.__editor.getState().setTab(id), tab)
      await page.waitForTimeout(250)
      await shot(`3-${tab}`)
    }
    await page.evaluate(() => {
      const s = window.__editor.getState()
      s.setTab('adjust')
      s.setValue('light.exposure', 0.6, { commit: true })
      s.setValue('presence.saturation', 30, { commit: true })
      s.toggleFlag('split')
    })
    await page.waitForTimeout(400)
    await shot('4-split')
    await page.evaluate(() => {
      const s = window.__editor.getState()
      s.toggleFlag('split')
      s.zoomTo(1, { x: 100, y: 100 })
      s.openDialog('shortcuts')
    })
    await page.waitForTimeout(300)
    await shot('5-shortcuts')
    await page.evaluate(() => window.__editor.getState().openDialog('presets'))
    await page.waitForTimeout(300)
    await shot('6-presets')
    await page.evaluate(() => {
      const s = window.__editor.getState()
      s.closeDialog()
      s.toast('설정을 복사했어요.', 'ok')
    })
    if (size.mobile) {
      await page.click('.topbar-right .narrow-only')
      await page.waitForTimeout(250)
      await shot('7-menu')
      await page.keyboard.press('Escape')
    }
    report.push({ size: size.name, errors, layout })
    await ctx.close()
  }
  await browser.close()
  console.log(JSON.stringify(report, null, 1))
  if (report.some((r) => r.errors.length > 0)) process.exitCode = 1
}

run().catch((e) => {
  console.error(e)
  process.exit(1)
})
