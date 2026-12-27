// 터치(휴대폰) 확인: node tests/tools/touch.cjs — 375px, 손가락 끌기 · 두 손가락 확대
const path = require('node:path')
const fs = require('node:fs')
const { chromium } = require('playwright')
const T = require('./lib.cjs')
const { check, f3 } = T
const URL = process.env.TOOLS_URL || 'http://localhost:5227/'
const near = (a, b, tol) => Math.abs(a - b) <= tol

;(async () => {
  fs.mkdirSync(T.OUT, { recursive: true })
  const browser = await chromium.launch()
  const ctx = await browser.newContext({ viewport: { width: 375, height: 760 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true })
  const page = await ctx.newPage()
  const errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push('PAGEERR ' + String(e)))
  const cdp = await ctx.newCDPSession(page)
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, i) => ({ x: p.x, y: p.y, id: p.id ?? i })) })
  const swipe = async (from, to, steps = 8) => {
    await touch('touchStart', [from])
    for (let i = 1; i <= steps; i++) await touch('touchMove', [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }])
    await page.waitForTimeout(50)
    await touch('touchEnd', [])
    await page.waitForTimeout(80)
  }
  const shot = async (name) => {
    await page.waitForTimeout(150)
    await page.screenshot({ path: path.join(T.OUT, `touch-375-${name}.png`) })
  }
  try {
    await page.goto(URL)
    await page.waitForSelector('.empty, .viewport', { timeout: 30000 })
    await page.evaluate(() => {
      indexedDB.deleteDatabase('hyeonsangsil')
      localStorage.clear()
    })
    await page.reload()
    await page.waitForSelector('.empty')
    await page.evaluate(async () => {
      window.__geo = await import('/src/core/geometry.ts')
    })
    await T.openFiles(page, [T.FILES.scene])
    const coarse = await page.evaluate(() => matchMedia('(pointer: coarse)').matches)
    await page.locator('#panel-tab-crop').tap()
    await page.waitForTimeout(250)
    let s = await T.snap(page)
    let box = await T.rect(page, '.crop-box')
    check('터치: 자르기 탭', s.tool === 'crop' && coarse, `pointer coarse ${coarse}`)
    // 귀에서 12px 밖을 잡아 끈다
    await swipe({ x: box.r + 12, y: box.b + 12 }, { x: box.r + 12 - 70, y: box.b + 12 - 40 })
    let b2 = await T.rect(page, '.crop-box')
    s = await T.snap(page)
    check('터치: 귀 밖 12px 를 잡아 끌기', near(box.r - b2.r, 70, 1.5) && near(box.b - b2.b, 40, 1.5) && !s.dirty && s.label === '자르기', `${f3(box.r - b2.r)}, ${f3(box.b - b2.b)}`)
    await swipe({ x: b2.cx, y: b2.cy }, { x: b2.cx + 25, y: b2.cy + 15 })
    box = await T.rect(page, '.crop-box')
    check('터치: 안쪽 끌어 이동', near(box.x - b2.x, 25, 1.5) && near(box.y - b2.y, 15, 1.5), `${f3(box.x - b2.x)}, ${f3(box.y - b2.y)}`)
    await shot('01-crop')
    // 두 손가락 벌리기 = 확대(틀 값은 그대로)
    s = await T.snap(page)
    const geo0 = JSON.stringify(s.geo)
    const hl0 = s.hl
    const vp = await T.rect(page, '.viewport')
    const scale0 = s.scale
    const a = { x: vp.cx - 30, y: vp.cy, id: 0 }
    const b = { x: vp.cx + 30, y: vp.cy, id: 1 }
    await touch('touchStart', [a])
    await touch('touchStart', [a, b])
    for (let i = 1; i <= 8; i++) await touch('touchMove', [{ ...a, x: a.x - i * 8 }, { ...b, x: b.x + i * 8 }])
    await touch('touchEnd', [])
    await page.waitForTimeout(120)
    s = await T.snap(page)
    check('터치: 두 손가락 벌리면 확대, 틀은 그대로', s.scale > scale0 * 2 && !s.view.fit && JSON.stringify(s.geo) === geo0 && s.hl === hl0 && !s.dirty, `배율 ${f3(scale0)} → ${f3(s.scale)}`)
    await shot('02-crop-pinched')
    await page.locator('.crop-actions .btn', { hasText: '적용' }).tap()
    await page.waitForTimeout(200)
    s = await T.snap(page)
    check('터치: 적용', s.tool === 'none' && s.geo.crop.w < 1)

    // 부분 보정
    await page.locator('#panel-tab-mask').tap()
    await page.locator('.mask-add .btn', { hasText: '원형' }).tap()
    await page.waitForTimeout(150)
    const hs = await T.rect(page, '.mask-handle[data-kind="move"]')
    await swipe({ x: hs.cx + 14, y: hs.cy + 14 }, { x: hs.cx + 14 + 40, y: hs.cy + 14 - 20 })
    const hs2 = await T.rect(page, '.mask-handle[data-kind="move"]')
    check('터치: 손잡이 44px, 가장자리를 잡아도 끌림', near(hs.w, 44, 0.5) && near(hs2.cx - hs.cx, 40, 1.5) && near(hs2.cy - hs.cy, -20, 1.5), `손잡이 ${f3(hs.w)}px 이동 ${f3(hs2.cx - hs.cx)}, ${f3(hs2.cy - hs.cy)}`)
    await page.locator('.mask-add .icon-btn').tap()
    await shot('03-mask')

    // 흰색 고르기
    await page.evaluate(() => window.__ed().setTool('wbpick'))
    await page.waitForTimeout(100)
    const spot = (await T.orientedToPage(page, [{ x: 0.3, y: 0.3 }]))[0]
    await touch('touchStart', [spot])
    await page.waitForTimeout(200)
    await shot('04-wb-touch')
    const loupe = await T.rect(page, '.wb-loupe')
    await touch('touchEnd', [])
    await page.waitForTimeout(250)
    s = await T.snap(page)
    check('터치: 누른 자리로 흰색 고르기(돋보기는 손가락 위)', s.tool === 'none' && s.label === '흰색 고르기' && !!loupe && loupe.b < spot.y, `색온도 ${f3(s.wb.temp)} 돋보기 아래 ${loupe ? f3(loupe.b) : '-'} < ${f3(spot.y)}`)
  } catch (e) {
    check('끝까지 돎', false, String(e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : e))
  }
  check('콘솔 오류 없음', errors.length === 0, errors.slice(0, 3).join(' | '))
  await browser.close()
  const bad = T.results.filter((r) => !r.ok).length
  console.log(`\n${T.results.length - bad}/${T.results.length} 통과`)
  process.exit(bad ? 1 : 0)
})()
