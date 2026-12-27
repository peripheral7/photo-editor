// 터치(375px)로 기준선 긋기: node tests/crop3/touch.cjs — 한 손가락 = 선, 두 손가락 = 확대 · 이동(선 안 생김)
const path = require('node:path')
const fs = require('node:fs')
const { chromium } = require('playwright')
process.env.TOOLS_URL = process.env.TOOLS_URL || 'http://localhost:5237/'
const T = require('../tools/lib.cjs')
const { check, f3 } = T
const OUT = path.join(__dirname, '..', 'out', 'crop3')

;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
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
    await page.waitForTimeout(120)
  }
  const shot = async (name) => {
    await page.waitForTimeout(200)
    await page.screenshot({ path: path.join(OUT, `touch-375-${name}.png`) })
  }
  const snap = () =>
    page.evaluate(async () => {
      const gs = await import('/src/ui/overlays/guideSession.ts')
      const s = window.__editor.getState()
      const d = s.current()
      const g = d.params.geometry
      const o = window.__geo.orientedSize(g, d.width, d.height)
      return { tool: s.tool, geo: g, scale: s.viewTransform().scale, inside: window.__geo.cropInside(g.crop, o.width, o.height, g, 1e-7), hl: d.history.length, label: d.history[d.historyIndex].label.ko, guides: gs.currentGuides(), on: gs.useGuideStore.getState().on }
    })
  const toPage = (pts) => T.orientedToPage(page, pts)
  try {
    await page.goto(process.env.TOOLS_URL)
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
    await page.locator('#panel-tab-crop').tap()
    await page.waitForTimeout(250)
    const toggle = page.locator('.crop-guide-toggle')
    await toggle.scrollIntoViewIfNeeded()
    await toggle.tap()
    await page.waitForTimeout(200)
    let s = await snap()
    const visible = await page.evaluate(() => {
      const r = document.querySelector('.crop-guides .slider').getBoundingClientRect()
      const a = document.querySelector('.crop-actions').getBoundingClientRect()
      return r.bottom <= a.top + 1 && r.top > 0
    })
    check('터치: 기준선 모드 켬 · 세기 칸이 보임', s.on && visible)
    const L = [
      { x0: 0.2, y0: 0.2, x1: 0.24, y1: 0.75 },
      { x0: 0.78, y0: 0.2, x1: 0.73, y1: 0.75 },
      { x0: 0.35, y0: 0.5, x1: 0.9, y1: 0.53 },
    ]
    let [a, b] = await toPage([{ x: L[0].x0, y: L[0].y0 }, { x: L[0].x1, y: L[0].y1 }])
    await swipe(a, b)
    s = await snap()
    check('터치: 한 손가락으로 세로선', s.guides.length === 1 && s.guides[0].kind === 'v' && Math.abs(s.guides[0].x1 - L[0].x1) < 0.01, JSON.stringify(s.guides[0]))
    // 두 손가락: 확대만, 선은 안 생김
    const sc0 = s.scale
    const vp = await T.rect(page, '.viewport')
    const p0 = [{ x: vp.cx - 40, y: vp.cy + 60, id: 0 }, { x: vp.cx + 40, y: vp.cy + 60, id: 1 }]
    await touch('touchStart', [p0[0]])
    await touch('touchMove', [{ ...p0[0], x: p0[0].x - 30 }])
    await touch('touchStart', [{ ...p0[0], x: p0[0].x - 30 }, p0[1]])
    for (let i = 1; i <= 6; i++) await touch('touchMove', [{ ...p0[0], x: p0[0].x - 30 - i * 8 }, { ...p0[1], x: p0[1].x + i * 8 }])
    await touch('touchEnd', [])
    await page.waitForTimeout(150)
    s = await snap()
    check('터치: 두 손가락 = 확대, 긋던 선은 버림', s.guides.length === 1 && s.scale > sc0 * 1.2, `배율 ${f3(sc0)} → ${f3(s.scale)}`)
    await shot('01-zoomed')
    await page.evaluate(() => window.__editor.getState().fitView())
    await page.waitForTimeout(150)
    for (const l of L.slice(1)) {
      ;[a, b] = await toPage([{ x: l.x0, y: l.y0 }, { x: l.x1, y: l.y1 }])
      await swipe(a, b)
    }
    s = await snap()
    check('터치: 선 3개 → 풀어 넣음', s.guides.length === 3 && s.guides.map((g) => g.kind).join('') === 'vvh' && s.label === '기준선 맞추기' && s.inside && (s.geo.vertical !== 0 || s.geo.straighten !== 0), `기울임 ${s.geo.straighten} 수직 ${s.geo.vertical} 수평 ${s.geo.horizontal}`)
    // 끝점을 손가락으로 끌기
    const mid = await toPage([{ x: (s.guides[0].x0 + s.guides[0].x1) / 2, y: (s.guides[0].y0 + s.guides[0].y1) / 2 }])
    await page.touchscreen.tap(mid[0].x, mid[0].y)
    await page.waitForTimeout(120)
    const end = await T.rect(page, '[data-guide-end]')
    const before = s.guides[0]
    await swipe({ x: end.cx + 8, y: end.cy + 8 }, { x: end.cx + 30, y: end.cy - 12 })
    s = await snap()
    check('터치: 선을 눌러 고르고 끝점(44px 자리) 끌어 고치기', s.guides.length === 3 && (Math.abs(s.guides[0].x0 - before.x0) > 0.01 || Math.abs(s.guides[0].y0 - before.y0) > 0.01) && end.w === 44, `자리 ${end.w}px`)
    await shot('02-guides')
    check('콘솔 오류 없음', errors.length === 0, errors.slice(0, 3).join(' | '))
  } catch (err) {
    check('실행', false, String(err && err.stack ? err.stack : err))
    await shot('99-error').catch(() => {})
  } finally {
    await browser.close()
    process.exitCode = T.results.some((r) => !r.ok) ? 1 : 0
  }
})()
