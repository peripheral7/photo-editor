// 통합 확인 공통 도우미(Playwright · 헤드리스 Chromium)
//   PHOTO_VITE_CACHE=node_modules/.vite-int npx vite --port 5195 &
const path = require('node:path')
const fs = require('node:fs')
const { chromium } = require('playwright')

const ROOT = path.join(__dirname, '..', '..')
const OUT = path.join(ROOT, 'tests', 'out', 'integrate')
const ASSETS = path.join(ROOT, 'tests', 'assets')
const DEC = path.join(ROOT, 'tests', 'decode', 'assets')

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}
const f3 = (x) => (typeof x === 'number' ? x.toFixed(3) : String(x))

async function boot(url, viewport = { width: 1400, height: 900 }) {
  fs.mkdirSync(OUT, { recursive: true })
  const browser = await chromium.launch()
  const ctx = await browser.newContext({ viewport })
  const page = await ctx.newPage()
  const errors = []
  const requests = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push('PAGEERR ' + String(e)))
  page.on('request', (r) => {
    const u = r.url()
    if (!u.startsWith(url) && !u.startsWith('blob:') && !u.startsWith('data:')) requests.push(u)
  })
  const hasStore = () => page.waitForFunction(() => window.__editor || window.__int, null, { timeout: 30000 })
  await page.goto(url)
  await page.waitForSelector('.empty, .viewport', { timeout: 30000 })
  await page.waitForTimeout(1500)
  await page.goto(url)
  await page.waitForSelector('.empty, .viewport', { timeout: 30000 })
  await page.evaluate(async () => {
    indexedDB.deleteDatabase('hyeonsangsil')
    localStorage.clear()
  })
  await page.reload()
  await page.waitForSelector('.empty')
  await inject(page)
  return { browser, page, errors, requests, hasStore }
}

/** 개발 서버에서만: 앱이 쓰는 것과 같은 모듈을 window.__int 로 */
async function inject(page) {
  await page.evaluate(async () => {
    if (!window.__editor) return
    const [m, d, a, c] = await Promise.all([import('/src/state/modules.ts'), import('/src/core/defaults.ts'), import('/src/auto/index.ts'), import('/src/core/color.ts')])
    window.__int = { ...c, ...d, ...a, ...m }
  })
}

/** 파일 고르기로 열기(빈 화면의 단추 또는 위 띠 열기) */
async function openFiles(page, files, { timeout = 120000 } = {}) {
  const btn = (await page.locator('.empty .btn').count()) > 0 ? '.empty .btn' : '.topbar-open'
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator(btn).first().click()])
  await chooser.setFiles(files)
  await waitReady(page, timeout, path.basename(files[0]))
}

async function waitReady(page, timeout = 120000, name = null) {
  await page.waitForFunction(
    (name) => {
      const s = window.__editor.getState()
      const d = s.current()
      if (!d || (name && d.name !== name)) return false
      return d.status === 'error' || (s.shownId === s.currentId && d.status === 'ready' && d.stats)
    },
    name,
    { timeout },
  )
  await page.waitForTimeout(150)
}

/** 화면 캔버스를 바로 그려 읽는다 → 평균 · 표준편차 · 불투명 비율 */
const canvasStats = (page) =>
  page.evaluate(() => {
    const s = window.__editor.getState()
    const r = s.getRenderer()
    r.setParams(s.resolved())
    r.setView(s.viewTransform())
    r.setFlags(s.flags)
    if (r.renderNow) r.renderNow()
    const src = r.canvas
    const c = document.createElement('canvas')
    c.width = src.width
    c.height = src.height
    const g = c.getContext('2d', { willReadFrequently: true })
    g.drawImage(src, 0, 0)
    const d = g.getImageData(0, 0, c.width, c.height).data
    let n = 0
    let sr = 0
    let sg = 0
    let sb = 0
    let s2 = 0
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 250) continue
      n++
      sr += d[i]
      sg += d[i + 1]
      sb += d[i + 2]
      const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]
      s2 += l * l
    }
    const mean = (0.2126 * sr + 0.7152 * sg + 0.0722 * sb) / Math.max(1, n)
    return { w: c.width, h: c.height, cover: n / (d.length / 4), r: sr / Math.max(1, n), g: sg / Math.max(1, n), b: sb / Math.max(1, n), mean, std: Math.sqrt(Math.max(0, s2 / Math.max(1, n) - mean * mean)) }
  })

/** 지금 편집값으로 작은 그림을 그려 잰다(0..255) */
const thumbStats = (page, edge = 256, mod = null) =>
  page.evaluate(
    ({ edge, mod }) => {
      const s = window.__editor.getState()
      const r = s.getRenderer()
      const d = s.current()
      let p = s.exportParams()
      if (mod) p = { ...p, ...mod }
      const img = r.renderThumb(window.__int.resolveParams(p, { linearSource: d.linearSource }), edge)
      const a = img.data
      const lum = []
      let sr = 0
      let sg = 0
      let sb = 0
      let sat = 0
      let hi = 0
      let lo = 0
      const n = a.length / 4
      for (let i = 0; i < a.length; i += 4) {
        const R = a[i]
        const G = a[i + 1]
        const B = a[i + 2]
        sr += R
        sg += G
        sb += B
        lum.push(0.2126 * R + 0.7152 * G + 0.0722 * B)
        const mx = Math.max(R, G, B)
        const mn = Math.min(R, G, B)
        sat += mx > 0 ? (mx - mn) / mx : 0
        if (mx >= 254) hi++
        if (mx <= 1) lo++
      }
      lum.sort((x, y) => x - y)
      const q = (t) => lum[Math.min(n - 1, Math.floor(t * n))]
      return { w: img.width, h: img.height, r: sr / n, g: sg / n, b: sb / n, mean: lum.reduce((x, y) => x + y, 0) / n, p05: q(0.05), p50: q(0.5), p95: q(0.95), p99: q(0.99), sat: sat / n, clipHi: hi / n, clipLo: lo / n }
    },
    { edge, mod },
  )

const state = (page) =>
  page.evaluate(() => {
    const s = window.__editor.getState()
    const d = s.current()
    return {
      docs: s.docs.length,
      tab: s.tab,
      tool: s.tool,
      flags: s.flags,
      view: s.view,
      vt: s.viewTransform(),
      out: s.outSize(),
      toasts: s.toasts.map((x) => x.text),
      doc: d && {
        name: d.name,
        status: d.status,
        error: d.error,
        kind: d.kind,
        linear: d.linearSource,
        previewOnly: d.previewOnly,
        w: d.width,
        h: d.height,
        hi: d.historyIndex,
        hl: d.history.length,
        params: d.params,
        auto: d.auto,
        meta: d.meta,
        hasStats: !!d.stats,
      },
    }
  })

const shot = async (page, name, sel = null) => {
  const file = path.join(OUT, name + '.png')
  if (sel) await page.locator(sel).first().screenshot({ path: file })
  else await page.screenshot({ path: file })
  return file
}

/** 편집값 조합들을 한 장에 모아 그린다 → PNG. cells: [{ label, patch?, look?, auto? }] */
async function contactSheet(page, name, cells, { edge = 240, cols = 8 } = {}) {
  const url = await page.evaluate(
    ({ cells, edge, cols }) => {
      const s = window.__editor.getState()
      const r = s.getRenderer()
      const d = s.current()
      const I = window.__int
      const base = s.exportParams()
      const tiles = cells.map((c) => {
        let p = c.fromDefault ? I.defaultParams() : structuredClone(base)
        if (c.auto) p = I.applyPatch(p, I.autoAdjust(d.stats, c.auto, { strength: c.strength ?? 100, meta: d.meta ?? undefined, linearSource: d.linearSource }))
        if (c.patch) p = I.applyPatch(p, c.patch)
        if (c.look !== undefined) p = { ...p, look: { id: c.look, strength: c.strength ?? 100 } }
        if (c.base) p = { ...p, profile: { base: c.base } }
        return r.renderThumb(I.resolveParams(p, { linearSource: d.linearSource }), edge)
      })
      const tw = Math.max(...tiles.map((t) => t.width))
      const th = Math.max(...tiles.map((t) => t.height))
      const pad = 6
      const lab = 18
      const rows = Math.ceil(tiles.length / cols)
      const c = document.createElement('canvas')
      c.width = cols * (tw + pad) + pad
      c.height = rows * (th + lab + pad) + pad
      const g = c.getContext('2d')
      g.fillStyle = '#181818'
      g.fillRect(0, 0, c.width, c.height)
      g.font = '12px sans-serif'
      g.textBaseline = 'top'
      tiles.forEach((t, i) => {
        const x = pad + (i % cols) * (tw + pad)
        const y = pad + Math.floor(i / cols) * (th + lab + pad)
        g.putImageData(t, x, y)
        g.fillStyle = '#ddd'
        g.fillText(cells[i].label, x, y + th + 3, tw)
      })
      return c.toDataURL('image/png')
    },
    { cells, edge, cols },
  )
  const file = path.join(OUT, name + '.png')
  fs.writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'))
  return file
}

const summary = (errors) => {
  const fail = results.filter((r) => !r.ok)
  console.log(`\n${results.length - fail.length}/${results.length} 통과, 콘솔 오류 ${errors.length}`)
  for (const e of errors.slice(0, 12)) console.log('  ERR', e.slice(0, 300))
  return fail.length === 0 && errors.length === 0
}

module.exports = { inject, ROOT, OUT, ASSETS, DEC, check, f3, boot, openFiles, waitReady, canvasStats, thumbStats, state, shot, contactSheet, summary, results }
