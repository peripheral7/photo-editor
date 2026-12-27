// 2차 통합 확인 도우미(Playwright · 헤드리스 Chromium)
//   LANG=C.UTF-8 npx vite --config tests/integrate2/vite.config.ts
const path = require('node:path')
const fs = require('node:fs')
const { chromium } = require('playwright')

const ROOT = path.join(__dirname, '..', '..')
const OUT = path.join(ROOT, 'tests', 'out', 'integrate2')
const ASSETS = path.join(ROOT, 'tests', 'assets')
const FILES = { scene: path.join(ASSETS, 'scene.jpg'), nef: path.join(ASSETS, 'big', 'MCG_4583.NEF') }

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}
const f3 = (x) => (typeof x === 'number' ? x.toFixed(3) : String(x))

async function boot(url, { width = 1600, height = 1000, lang = 'ko', touch = false, fresh = true } = {}) {
  fs.mkdirSync(OUT, { recursive: true })
  const browser = await chromium.launch()
  const ctx = await browser.newContext({ viewport: { width, height }, acceptDownloads: true, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 })
  const page = await ctx.newPage()
  const errors = []
  const outside = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push('PAGEERR ' + String(e)))
  page.on('request', (r) => {
    const u = r.url()
    if (!u.startsWith(url) && !u.startsWith('blob:') && !u.startsWith('data:')) outside.push(u)
  })
  await page.goto(url)
  await page.waitForSelector('.empty, .viewport', { timeout: 60000 })
  await page.waitForTimeout(1200)
  if (fresh) {
    await page.evaluate((lang) => {
      indexedDB.deleteDatabase('hyeonsangsil')
      localStorage.clear()
      if (lang === 'en') localStorage.setItem('hyeonsangsil.prefs', JSON.stringify({ lang: 'en' }))
    }, lang)
    await page.reload()
    await page.waitForSelector('.empty', { timeout: 60000 })
  }
  return { browser, ctx, page, errors, outside }
}

async function openFiles(page, files, { timeout = 180000 } = {}) {
  const btn = (await page.locator('.empty .btn').count()) > 0 ? '.empty .btn' : '.topbar-open'
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator(btn).first().click()])
  await chooser.setFiles(files)
  await waitReady(page, timeout, path.basename(files[0]))
}

async function waitReady(page, timeout = 180000, name = null) {
  await page.waitForFunction(
    (name) => {
      const s = window.__editor ? window.__editor.getState() : null
      if (!s) return document.querySelector('.viewport-canvas') !== null && !document.querySelector('.viewport-busy, .progress')
      const d = s.current()
      if (!d || (name && d.name !== name)) return false
      return d.status === 'error' || (s.shownId === s.currentId && d.status === 'ready' && d.stats)
    },
    name,
    { timeout },
  )
  await page.waitForTimeout(250)
}

const st = (page) =>
  page.evaluate(() => {
    const s = window.__editor.getState()
    const d = s.current()
    return { tab: s.tab, tool: s.tool, flags: s.flags, out: s.outSize(), vt: s.viewTransform(), dialog: s.dialog, toasts: s.toasts.map((x) => x.text), doc: d && { name: d.name, status: d.status, kind: d.kind, linear: d.linearSource, w: d.width, h: d.height, hi: d.historyIndex, hl: d.history.length, params: d.params, auto: d.auto, dirty: d.dirty } }
  })

const shot = async (page, name, sel = null) => {
  const file = path.join(OUT, name + '.png')
  if (sel) await page.locator(sel).first().screenshot({ path: file })
  else await page.screenshot({ path: file })
  return file
}

/** 가로 넘침 · 잘린 글 찾기 */
const layout = (page) =>
  page.evaluate(() => {
    const clipped = []
    for (const el of document.querySelectorAll('button, .tab, [role="tab"], label, h1, h2, h3, .slider-label, p, span')) {
      if (!(el instanceof HTMLElement) || el.children.length > 0) continue
      const cs = getComputedStyle(el)
      if (cs.visibility === 'hidden' || cs.display === 'none' || el.offsetParent === null) continue
      if (el.scrollWidth > el.clientWidth + 1 && cs.overflow !== 'visible' && cs.textOverflow !== 'ellipsis' && (el.textContent || '').trim()) clipped.push(`${el.className}|${(el.textContent || '').trim().slice(0, 30)}`)
    }
    return { scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth, clipped: clipped.slice(0, 20) }
  })

const summary = (errors, outside = []) => {
  const fail = results.filter((r) => !r.ok)
  console.log(`\n${results.length - fail.length}/${results.length} 통과, 콘솔 오류 ${errors.length}, 바깥 요청 ${outside.length}`)
  for (const e of errors.slice(0, 12)) console.log('  ERR', e.slice(0, 300))
  for (const e of outside.slice(0, 12)) console.log('  OUT', e.slice(0, 200))
  for (const r of fail) console.log('  FAIL', r.name, r.detail)
  return fail.length === 0 && errors.length === 0 && outside.length === 0
}

module.exports = { ROOT, OUT, ASSETS, FILES, check, f3, boot, openFiles, waitReady, st, shot, layout, summary, results }
