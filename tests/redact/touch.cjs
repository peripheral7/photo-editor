// 터치로 네모 그리기 · 옮기기(375, 흉내)
//   node tests/redact/touch.cjs
const { chromium } = require('playwright')
const path = require('node:path')
const URL = process.env.REDACT_URL || 'http://localhost:5331/'

;(async () => {
  const browser = await chromium.launch()
  const ctx = await browser.newContext({ viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true })
  const page = await ctx.newPage()
  const cdp = await ctx.newCDPSession(page)
  const touch = async (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] })
  const swipe = async (a, b) => {
    await touch('touchStart', a.x, a.y)
    for (let i = 1; i <= 6; i++) await touch('touchMove', a.x + ((b.x - a.x) * i) / 6, a.y + ((b.y - a.y) * i) / 6)
    await touch('touchEnd')
    await page.waitForTimeout(200)
  }
  let ok = false
  try {
    await page.goto(URL)
    await page.waitForSelector('.empty')
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.empty .btn').first().click()])
    await chooser.setFiles(path.join(__dirname, '..', 'assets', 'scene.jpg'))
    await page.waitForFunction(() => window.__editor.getState().current()?.status === 'ready')
    await page.locator('#panel-tab-mask').click()
    await page.locator('.mask-sub .tab', { hasText: '가리기' }).click()
    const v = await page.locator('.viewport').boundingBox()
    const c = { x: v.x + v.width / 2, y: v.y + v.height / 2 }
    await swipe({ x: c.x - 100, y: c.y - 70 }, { x: c.x + 60, y: c.y + 50 })
    const list = () => page.evaluate(() => window.__editor.getState().current().params.redact.map((r) => [r.x, r.y, r.w, r.h]))
    const a = await list()
    await swipe({ x: c.x - 20, y: c.y - 10 }, { x: c.x + 20, y: c.y + 10 })
    const b = await list()
    // 두 번째는 네모 안에서 시작 → 새 네모가 아니라 옮기기
    console.log(JSON.stringify({ drawn: a.length, afterSecond: b.length, first: a[0] && a[0].map((n) => +n.toFixed(3)), moved: b[0] && b[0].map((n) => +n.toFixed(3)), label: await page.evaluate(() => { const d = window.__editor.getState().current(); return d.history[d.historyIndex].label.ko }) }))
    ok = a.length === 1 && b.length === 1 && Math.abs(b[0][0] - a[0][0]) > 0.02 && Math.abs(b[0][2] - a[0][2]) < 1e-6
    // 작은 네모(30×20): 손잡이가 덮어도 번호표를 끌어 옮긴다
    await swipe({ x: c.x - 150, y: c.y + 90 }, { x: c.x - 120, y: c.y + 110 })
    const s1 = await list()
    const tag = await page.locator('.redact-tag').nth(1).boundingBox()
    await swipe({ x: tag.x + tag.width / 2, y: tag.y + tag.height / 2 }, { x: tag.x + tag.width / 2 + 60, y: tag.y + tag.height / 2 - 30 })
    const s2 = await list()
    const small = s1.length === 2 && s2.length === 2 && Math.abs(s2[1][0] - s1[1][0]) > 0.05 && Math.abs(s2[1][2] - s1[1][2]) < 1e-6 && Math.abs(s2[1][3] - s1[1][3]) < 1e-6
    const grips = await page.locator('.mask-handle').count()
    console.log(JSON.stringify({ small, before: s1[1] && s1[1].map((n) => +n.toFixed(3)), after: s2[1] && s2[1].map((n) => +n.toFixed(3)), grips }))
    ok = ok && small && grips === 4
  } finally {
    await browser.close()
    process.exit(ok ? 0 : 1)
  }
})()
