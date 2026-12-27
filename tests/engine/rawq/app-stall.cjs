// 앱에서 큰 RAW 를 열 때 화면 스레드가 멈추는 곳을 잰다(longtask + 엔진 메서드별 시간)
//   node node_modules/.bin/vite --config tests/engine/rawq/vite.app.config.mjs &
//   node tests/engine/rawq/app-stall.cjs [파일…]   (APP_URL 기본 http://localhost:5197/)
const path = require('node:path')
const { chromium } = require('playwright')

const ROOT = path.join(__dirname, '..', '..', '..')
const URL = process.env.APP_URL || 'http://localhost:5197/'
const files = process.argv.slice(2).length ? process.argv.slice(2) : [path.join(ROOT, 'tests/assets/big/MCG_4583.NEF'), path.join(ROOT, 'tests/assets/big/big.dng')]

;(async () => {
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(URL)
  await page.waitForSelector('.empty, .viewport', { timeout: 60000 })
  await page.waitForTimeout(1500)
  await page.goto(URL)
  await page.waitForSelector('.empty', { timeout: 60000 })
  for (const file of files) {
    await page.evaluate(() => {
      const w = window
      w.__calls = []
      w.__long = []
      w.__po?.disconnect()
      w.__po = new PerformanceObserver((l) => { for (const e of l.getEntries()) w.__long.push([Math.round(e.startTime), Math.round(e.duration)]) })
      w.__po.observe({ entryTypes: ['longtask'] })
      const r = w.__editor.getState().getRenderer()
      if (r && !r.__wrapped) {
        r.__wrapped = true
        for (const name of ['setImage', 'readAnalysis', 'readHistogram', 'renderThumb', 'sampleSource']) {
          const f = r[name].bind(r)
          r[name] = (...a) => { const t = performance.now(); const v = f(...a); w.__calls.push([name, Math.round(t), Math.round((performance.now() - t) * 10) / 10]); return v }
        }
      }
    })
    const btn = (await page.locator('.empty .btn').count()) > 0 ? '.empty .btn' : '.topbar-open'
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator(btn).first().click()])
    await chooser.setFiles([file])
    await page.waitForFunction(() => window.__editor.getState().current()?.status === 'ready', null, { timeout: 240000 })
    // 온 크기가 올라오고 미리 만들기 · 히스토그램 · 작은 그림이 끝날 때까지
    await page.waitForTimeout(4000)
    const r = await page.evaluate(() => {
      const w = window
      const ready = w.__calls.filter((c) => c[0] === 'setImage').pop()
      const from = ready ? ready[1] : 0
      const eng = w.__editor.getState().getRenderer()
      return { calls: w.__calls.filter((c) => c[1] >= from - 5), long: w.__long.filter((l) => l[0] + l[1] >= from - 5), timings: eng.timings ? { ...eng.timings } : null, from }
    })
    const worst = r.long.reduce((m, l) => Math.max(m, l[1]), 0)
    console.log(path.basename(file), '| 온 원본 setImage 뒤 가장 긴 멈춤', worst, 'ms | longtask(시작−setImage, 길이)', JSON.stringify(r.long.map((l) => [l[0] - r.from, l[1]])), '| 엔진 호출(이름, 시작−setImage, ms)', JSON.stringify(r.calls.map((c) => [c[0], c[1] - r.from, c[2]])), '| timings', JSON.stringify(r.timings, (k, v) => (typeof v === 'number' ? Math.round(v) : v)))
  }
  if (errors.length) console.log('errors', errors.slice(0, 5))
  await browser.close()
})()
