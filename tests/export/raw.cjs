// 진짜 RAW 로 내보내기 확인: 크기 · EXIF(촬영 정보로 새로 씀) · 걸린 시간 · 화면 멈춤 · 30% 미만 축소의 세부
//   npx vite --config tests/export/vite.config.ts &
//   node tests/export/raw.cjs [RAW 파일]        (기본 tests/assets/big/MCG_4583.NEF — git 제외. 없으면 건너뛴다)
// 결과 파일은 EXPORT_RAW_OUT(기본 tests/out/export/raw, git 제외)에 둔다
const path = require('node:path')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { chromium } = require('playwright')

const URL = process.env.EXPORT_URL || 'http://localhost:5197/'
const ROOT = path.join(__dirname, '..', '..')
const RAW = process.argv[2] || path.join(ROOT, 'tests', 'assets', 'big', 'MCG_4583.NEF')
const FILES = process.env.EXPORT_RAW_OUT || path.join(ROOT, 'tests', 'out', 'export', 'raw')
const INSPECT = path.join(__dirname, 'inspect.py')
const KEY = 'hyeonsangsil.export'
const BASE = { format: 'jpeg', quality: 90, sizeMode: 'original', percent: 50, absKind: 'long', absPixels: 1920, megapixels: 12, fixedW: 1080, fixedH: 1350, fit: 'cover', padColor: '#ffffff', upscale: false, suffix: '-edit', keepExif: true }

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}
const info = (file) => JSON.parse(execFileSync('python3', [INSPECT, 'info', file], { encoding: 'utf8' }))[0]

async function run() {
  if (!fs.existsSync(RAW)) {
    console.log(`skip — ${RAW} 없음`)
    return
  }
  fs.mkdirSync(FILES, { recursive: true })
  const browser = await chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } })
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true })
  const page = await ctx.newPage()
  const errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push('PAGEERR ' + String(e)))
  await page.goto(URL)
  await page.waitForFunction(() => window.__editor, null, { timeout: 60000 })
  await page.waitForTimeout(2500)
  await page.goto(URL)
  await page.waitForSelector('.empty')
  await page.evaluate(() => {
    indexedDB.deleteDatabase('hyeonsangsil')
    localStorage.clear()
  })
  await page.reload()
  await page.waitForSelector('.empty')
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.empty .btn').first().click()])
  await chooser.setFiles([RAW])
  await page.waitForFunction(
    () => {
      const s = window.__editor.getState()
      const d = s.current()
      return d && s.shownId === s.currentId && d.status === 'ready' && d.stats
    },
    null,
    { timeout: 240000 },
  )
  const doc = await page.evaluate(() => {
    const d = window.__editor.getState().current()
    return { name: d.name, width: d.width, height: d.height, kind: d.kind, linear: d.linearSource, meta: d.meta, detail: d.params.detail }
  })
  const stem = doc.name.replace(/\.[^.]+$/, '')
  console.log(`${doc.name} ${doc.width}×${doc.height} ${doc.kind} 선형 ${doc.linear} · 세부 처음 값 ${JSON.stringify(doc.detail)}`)

  const exportOne = async (patch, saveAs) => {
    await page.evaluate(([key, last]) => localStorage.setItem(key, JSON.stringify({ last })), [KEY, { ...BASE, ...patch }])
    await page.locator('.topbar-export').click()
    await page.waitForSelector('.xp')
    const t0 = Date.now()
    await page.waitForFunction(() => /MB|KB/.test(document.querySelectorAll('.xp-facts dd')[2]?.textContent ?? ''), null, { timeout: 180000 })
    const estimateMs = Date.now() - t0
    const shown = await page.evaluate(() => [...document.querySelectorAll('.xp-facts dd')].map((x) => x.textContent.trim()))
    await page.evaluate(() => {
      window.__gaps = []
      let last = performance.now()
      const tick = () => {
        const now = performance.now()
        window.__gaps.push(now - last)
        last = now
        window.__raf = requestAnimationFrame(tick)
      }
      window.__raf = requestAnimationFrame(tick)
    })
    const t1 = Date.now()
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 600000 }), page.locator('.dialog-foot .btn[data-variant="primary"]').click()])
    const ms = Date.now() - t1
    const gaps = await page.evaluate(() => {
      cancelAnimationFrame(window.__raf)
      const g = window.__gaps.slice(2).sort((a, b) => a - b)
      return { max: Math.round(g[g.length - 1] ?? 0), p95: Math.round(g[Math.floor(g.length * 0.95)] ?? 0), n: g.length }
    })
    const file = path.join(FILES, saveAs)
    await download.saveAs(file)
    await page.waitForSelector('.xp', { state: 'detached', timeout: 30000 })
    return { file, name: download.suggestedFilename(), shown, ms, gaps, estimateMs, f: info(file), bytes: fs.statSync(file).size }
  }

  const mb = (b) => `${(b / 1048576).toFixed(2)} MB`
  {
    const r = await exportOne({ sizeMode: 'original' }, 'full.jpg')
    const m = doc.meta
    const close = (a, b) => (b === undefined ? a === undefined : Math.abs(a - b) / b < 0.01)
    check('RAW 원본 크기', r.f.width === doc.width && r.f.height === doc.height && r.name === `${stem}-edit.jpg`, `${r.name} ${r.f.width}×${r.f.height} ${mb(r.bytes)} · 예상 ${r.shown[2]}(${r.estimateMs}ms 뒤) · 내보내기 ${r.ms}ms · 프레임 틈 최대 ${r.gaps.max}ms · 95% ${r.gaps.p95}ms (${r.gaps.n}프레임)`)
    check('RAW EXIF: 제조사 · 기종 · ISO · 셔터 · 조리개 · 초점거리 · 시각', r.f.exif.Make === m.make && r.f.exif.Model === m.model && r.f.exif.Orientation === 1 && r.f.sub.ISO === m.iso && close(r.f.sub.ExposureTime, m.shutter) && close(r.f.sub.FNumber, m.aperture) && close(r.f.sub.FocalLength, m.focalLength) && (!m.takenAt || r.f.sub.DateTimeOriginal === m.takenAt.slice(0, 19).replace(/-/g, ':').replace('T', ' ')) && r.f.sub.PixelXDimension === doc.width && r.f.sub.ColorSpace === 1, `읽은 값 ${JSON.stringify({ ...r.f.exif, ...r.f.sub })} · 화면 값 ${JSON.stringify({ make: m.make, model: m.model, lens: m.lens, iso: m.iso, shutter: m.shutter, aperture: m.aperture, focal: m.focalLength, takenAt: m.takenAt })}`)
    const kb = (/MB/.test(r.shown[2]) ? 1024 : 1) * Number(/([\d.]+)/.exec(r.shown[2])?.[1])
    check('RAW 예상 용량 ±20%', Math.abs(kb * 1024 - r.bytes) / r.bytes < 0.2, `예상 ${r.shown[2]} · 실제 ${mb(r.bytes)}`)
  }
  {
    const r = await exportOne({ sizeMode: 'fixed', fixedW: 1080, fixedH: 1350, fit: 'cover' }, 'insta.jpg')
    check('RAW 인스타 세로 1080×1350', r.f.width === 1080 && r.f.height === 1350 && r.f.sub.PixelXDimension === 1080 && r.f.sub.PixelYDimension === 1350, `${r.f.width}×${r.f.height} ${Math.round(r.bytes / 1024)} KB(예상 ${r.shown[2]}) · ${r.ms}ms`)
  }
  {
    const r = await exportOne({ sizeMode: 'absolute', absKind: 'long', absPixels: 1920 }, 'long1920.jpg')
    check('RAW 긴 변 1920', Math.max(r.f.width, r.f.height) === 1920, `${r.f.width}×${r.f.height} ${Math.round(r.bytes / 1024)} KB(예상 ${r.shown[2]}) · ${r.ms}ms`)
  }

  // 30% 미만: 내보내기 길(큰 크기로 그린 뒤 줄임)이 세부를 뺀 엔진 직접 축소보다 「원본 크기로 그려 줄인 것」에 가까운가
  const d = await page.evaluate(async () => {
    const ex = await import('/src/export/index.ts')
    const looks = await import('/src/looks/index.ts')
    const s = window.__editor.getState()
    const doc = s.current()
    const src = { width: doc.width, height: doc.height, linearSource: doc.linearSource }
    const r = s.getRenderer()
    // 세부가 잘 드러나게 선명을 올린다
    const params = { ...s.exportParams(doc.id), detail: { ...s.exportParams(doc.id).detail, sharpen: 120 } }
    const settings = { ...ex.DEFAULT_SETTINGS, sizeMode: 'percent', percent: 20 }
    const mine = (await ex.renderOne(r, params, src, settings)).canvas
    const resolved = looks.resolveParams(params, { linearSource: doc.linearSource })
    const direct = await r.renderFull(resolved, { maxEdge: Math.max(mine.width, mine.height) })
    const full = await r.renderFull(resolved)
    const shrink = (c) => {
      let cur = c
      while (cur.width / mine.width > 2) {
        const h = new OffscreenCanvas(Math.ceil(cur.width / 2), Math.ceil(cur.height / 2))
        const x = h.getContext('2d')
        x.imageSmoothingQuality = 'high'
        x.drawImage(cur, 0, 0, h.width, h.height)
        cur = h
      }
      const o = new OffscreenCanvas(mine.width, mine.height)
      const x = o.getContext('2d')
      x.imageSmoothingQuality = 'high'
      x.drawImage(cur, 0, 0, o.width, o.height)
      return o
    }
    const ref = shrink(full)
    const px = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    const A = px(mine)
    const B = px(direct.width === mine.width && direct.height === mine.height ? direct : shrink(direct))
    const C = px(ref)
    let ac = 0
    let bc = 0
    for (let i = 0; i < C.length; i += 4) {
      ac += Math.abs(A[i] - C[i]) + Math.abs(A[i + 1] - C[i + 1]) + Math.abs(A[i + 2] - C[i + 2])
      bc += Math.abs(B[i] - C[i]) + Math.abs(B[i + 1] - C[i + 1]) + Math.abs(B[i + 2] - C[i + 2])
    }
    const n = (C.length / 4) * 3
    return { size: `${mine.width}×${mine.height}`, direct: `${direct.width}×${direct.height}`, mine: +(ac / n).toFixed(3), plain: +(bc / n).toFixed(3) }
  })
  check('20% 축소: 세부를 살린 길이 기준(원본 크기로 그려 줄임)에 더 가깝다', d.mine < d.plain, `${d.size} · 내보내기 길 평균 차이 ${d.mine} · 엔진 직접 축소(세부 없음) ${d.plain}`)

  const real = errors.filter((e) => !/GL Driver Message|GPU stall/.test(e))
  check('콘솔 오류 없음', real.length === 0, real.slice(0, 5).join(' | '))
  await browser.close()
  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length} / ${results.length} 통과`)
  if (failed.length > 0) process.exitCode = 1
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
