// 배포 모양 확인: 빌드 결과를 하위 경로(/photo-editor/)로 서빙해 워커 · wasm · 글꼴 · 고지 파일이 제대로 읽히는지 본다
//   npm run build   →   node tests/export/pages.cjs [dist 폴더] [RAW 파일]
//   (기본 dist/ · tests/assets/big/MCG_4583.NEF — 없으면 tests/decode/assets/scene.dng)
// 빌드에는 시험용 창구(window.__editor)가 없어 화면만으로 본다. 결과: tests/out/export/pages/*
const path = require('node:path')
const fs = require('node:fs')
const http = require('node:http')
const { execFileSync } = require('node:child_process')
const { chromium } = require('playwright')

const ROOT = path.join(__dirname, '..', '..')
const DIST = path.resolve(process.argv[2] || path.join(ROOT, 'dist'))
const BIG = path.join(ROOT, 'tests', 'assets', 'big', 'MCG_4583.NEF')
const RAW = process.argv[3] || (fs.existsSync(BIG) ? BIG : path.join(ROOT, 'tests', 'decode', 'assets', 'scene.dng'))
const OUT = path.join(ROOT, 'tests', 'out', 'export', 'pages')
const SUB = '/photo-editor/'
const PORT = Number(process.env.PAGES_PORT || 5391)
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json' }

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}

/** GitHub Pages 처럼: 하위 경로 밖은 404, 폴더는 index.html */
function serve() {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0])
    if (!url.startsWith(SUB)) {
      res.writeHead(404).end('not found')
      return
    }
    let file = path.join(DIST, url.slice(SUB.length))
    if (!file.startsWith(DIST)) {
      res.writeHead(403).end()
      return
    }
    if (url.endsWith('/')) file = path.join(file, 'index.html')
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404).end('not found')
        return
      }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' }).end(data)
    })
  })
  return new Promise((resolve) => server.listen(PORT, '127.0.0.1', () => resolve(server)))
}

async function run() {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    console.error(`${DIST} 에 빌드 결과가 없어요. npm run build 먼저.`)
    process.exit(1)
  }
  fs.mkdirSync(OUT, { recursive: true })
  const files = fs.readdirSync(path.join(DIST, 'assets'))
  const libraw = files.filter((f) => /^libraw.*\.js$/.test(f))
  check('빌드: libraw JS 조각 하나 · wasm 하나', libraw.length === 1 && files.filter((f) => f.endsWith('.wasm')).length === 1, `${libraw.join(' ')} · ${files.filter((f) => f.endsWith('.wasm')).join(' ')}`)
  check('빌드: 고지 파일이 들어 있음', fs.existsSync(path.join(DIST, 'licenses.txt')), `${fs.existsSync(path.join(DIST, 'licenses.txt')) ? fs.statSync(path.join(DIST, 'licenses.txt')).size : 0}바이트`)
  const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8')
  const abs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => u.startsWith('/') || /^https?:/.test(u))
  check('index.html: 절대 경로 · 바깥 주소 없음', abs.length === 0, abs.join(' '))

  const server = await serve()
  const base = `http://127.0.0.1:${PORT}${SUB}`
  const browser = await chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } })
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true })
  const page = await ctx.newPage()
  const errors = []
  const seen = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push('PAGEERR ' + String(e)))
  ctx.on('response', (r) => seen.push({ url: r.url(), status: r.status() }))
  ctx.on('requestfailed', (r) => seen.push({ url: r.url(), status: 0 }))
  try {
    await page.goto(base)
    await page.waitForSelector('.empty')
    await page.evaluate(() => document.fonts.ready)
    const font = await page.evaluate(() => ({ family: getComputedStyle(document.body).fontFamily, loaded: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family) }))
    check('글꼴 Pretendard 가 읽힘', /Pretendard/.test(font.family) && font.loaded.some((f) => /Pretendard/.test(f)) && seen.some((s) => s.url.endsWith('.woff2') && s.status === 200), `woff2 ${seen.filter((s) => s.url.endsWith('.woff2')).length}개 · ${[...new Set(font.loaded)].join(', ')}`)
    await page.screenshot({ path: path.join(OUT, 'empty.png') })

    // 고지 링크
    const link = page.locator('.empty-link')
    const href = await link.getAttribute('href')
    const [pop] = await Promise.all([ctx.waitForEvent('page'), link.click()])
    await pop.waitForLoadState()
    const text = await pop.evaluate(() => document.body.innerText)
    check('「오픈소스 고지」 링크가 하위 경로의 licenses.txt 를 연다', pop.url() === `${base}licenses.txt` && text.startsWith('현상실 — 오픈소스 고지') && text.includes('GNU LESSER GENERAL PUBLIC LICENSE') && text.includes('SIL OPEN FONT LICENSE'), `${href} → ${pop.url()} · ${text.length}자`)
    await pop.screenshot({ path: path.join(OUT, 'licenses.png') })
    await pop.close()

    // RAW 열기(워커 + wasm)
    const t0 = Date.now()
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.empty .btn').first().click()])
    await chooser.setFiles([RAW])
    await page.waitForSelector('.auto-card:not([disabled])', { timeout: 240000 })
    await page.waitForFunction(() => /\d{3,5}\s*×\s*\d{3,5}/.test(document.querySelector('.panel-meta')?.textContent || ''), null, { timeout: 240000 })
    await page.waitForTimeout(1500)
    const meta = (await page.locator('.panel-meta').innerText()).replace(/\s+/g, ' ').trim()
    const worker = seen.filter((s) => /assets\/worker-.*\.js$/.test(s.url))
    const wasm = seen.filter((s) => s.url.endsWith('.wasm'))
    const lib = seen.filter((s) => /assets\/libraw-.*\.js$/.test(s.url))
    check(`RAW 열림(${path.basename(RAW)})`, /NEF|DNG|RAW/i.test(meta), `${((Date.now() - t0) / 1000).toFixed(1)}초 · ${meta}`)
    check('워커 · libraw JS · wasm 을 하위 경로에서 읽음', worker.length > 0 && wasm.length > 0 && lib.length > 0 && [...worker, ...wasm, ...lib].every((s) => s.status === 200 && s.url.startsWith(base)), [...worker, ...lib, ...wasm].map((s) => `${s.status} ${s.url.replace(base, '')}`).join(' · '))
    await page.screenshot({ path: path.join(OUT, 'open.png') })

    // 내보내기까지
    await page.locator('.topbar-export').click()
    await page.waitForSelector('dialog[open] .xp')
    await page.locator('dialog[open] .xp-fav-pick', { hasText: '긴 변 1920' }).click()
    await page.waitForTimeout(2500)
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 300000 }), page.locator('.dialog-foot .btn[data-variant="primary"]').click()])
    const file = path.join(OUT, download.suggestedFilename())
    await download.saveAs(file)
    const i = JSON.parse(execFileSync('python3', [path.join(__dirname, 'inspect.py'), 'info', file], { encoding: 'utf8' }))[0]
    check('내보낸 파일: JPEG · EXIF 있음 · 위치 없음', i.format === 'JPEG' && Math.max(i.width, i.height) <= 1920 && i.exifBytes > 0 && !i.gpsTag, `${download.suggestedFilename()} ${i.width}×${i.height} ${i.exif.Model ?? ''} EXIF ${i.exifBytes}바이트`)
  } catch (err) {
    check('멈춤', false, String(err && err.stack ? err.stack : err).slice(0, 700))
    await page.screenshot({ path: path.join(OUT, 'stopped.png') }).catch(() => {})
  }
  const bad = seen.filter((s) => !s.url.startsWith('blob:') && !s.url.startsWith('data:') && (s.status !== 200 || !s.url.startsWith(base)))
  check('모든 요청이 하위 경로 안 · 200', bad.length === 0, bad.length ? bad.slice(0, 6).map((s) => `${s.status} ${s.url}`).join(' | ') : `${seen.length}건`)
  const real = errors.filter((e) => !/GL Driver Message|GPU stall/.test(e))
  check('콘솔 오류 없음', real.length === 0, real.slice(0, 5).join(' | '))
  await browser.close()
  server.close()
  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length} / ${results.length} 통과`)
  process.exit(failed.length > 0 ? 1 : 0)
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
