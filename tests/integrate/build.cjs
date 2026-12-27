// 빌드 결과 확인(스토어 없이 화면만으로): 열기 · RAW 워커 · HEIC · 자동 단추
//   npx vite build && npx vite preview --port 5196 --strictPort &
//   node tests/integrate/build.cjs   (INT_BUILD_URL 로 주소 바꾸기)
const path = require('node:path')
const fs = require('node:fs')
const { chromium } = require('playwright')
const L = require('./lib.cjs')
const { check, f3 } = L
const URL = process.env.INT_BUILD_URL || 'http://localhost:5196/'
const NEF = path.join(L.ASSETS, 'big', 'MCG_4583.NEF')

;(async () => {
  fs.mkdirSync(L.OUT, { recursive: true })
  const browser = await chromium.launch()
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage()
  const errors = []
  const outside = []
  const bad = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push('PAGEERR ' + String(e)))
  page.on('request', (r) => {
    const u = r.url()
    if (!u.startsWith(URL) && !u.startsWith('blob:') && !u.startsWith('data:')) outside.push(u)
  })
  page.on('response', (r) => r.status() >= 400 && bad.push(`${r.status()} ${r.url()}`))

  // 화면 캔버스를 찍어 페이지 안에서 다시 읽는다
  const stats = async () => {
    const png = await page.locator('.viewport canvas').first().screenshot()
    return page.evaluate(async (b64) => {
      const img = new Image()
      img.src = 'data:image/png;base64,' + b64
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const g = c.getContext('2d')
      g.drawImage(img, 0, 0)
      const d = g.getImageData(0, 0, c.width, c.height).data
      let n = 0
      let s = 0
      let s2 = 0
      for (let i = 0; i < d.length; i += 4) {
        const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]
        if (l < 14) continue
        n++
        s += l
        s2 += l * l
      }
      const mean = s / Math.max(1, n)
      return { cover: n / (d.length / 4), mean, std: Math.sqrt(Math.max(0, s2 / Math.max(1, n) - mean * mean)) }
    }, png.toString('base64'))
  }
  const open = async (file, timeout = 120000) => {
    const btn = (await page.locator('.empty .btn').count()) > 0 ? '.empty .btn' : '.topbar-open'
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator(btn).first().click()])
    await chooser.setFiles([file])
    const name = path.basename(file)
    await page.waitForFunction((name) => document.querySelector('.topbar-name')?.textContent === name && document.querySelector('.strip-frame[data-current]')?.getAttribute('data-status') === 'ready', name, { timeout })
    await page.waitForTimeout(700)
  }

  try {
    await page.goto(URL)
    await page.waitForSelector('.empty')
    check('빌드: 시험용 스토어 노출 없음', await page.evaluate(() => typeof window.__editor === 'undefined'))
    const files = [path.join(L.ASSETS, 'scene.jpg'), path.join(L.DEC, 'scene.dng'), path.join(L.DEC, 'scene.heic'), path.join(L.DEC, 'hlg.heic')]
    if (fs.existsSync(NEF)) files.push(NEF)
    for (const f of files) {
      const t0 = Date.now()
      await open(f, 180000)
      const s = await stats()
      const info = (await page.locator('.panel, aside').first().innerText()).split('\n').find((x) => /\d+\s*[×x]\s*\d+/.test(x)) || ''
      check(`빌드: ${path.basename(f)} 열림 · 그려짐`, s.cover > 0.1 && s.std > 8, `${Date.now() - t0}ms 덮음 ${f3(s.cover)} 평균 ${f3(s.mean)} 표준편차 ${f3(s.std)} | ${info.trim()}`)
    }
    // RAW 에서 자동 단추
    const before = await stats()
    await page.getByRole('button', { name: '드라마틱', exact: true }).click()
    await page.waitForTimeout(900)
    const after = await stats()
    check('빌드: 자동(드라마틱) 누르면 화면이 바뀜', Math.abs(after.mean - before.mean) > 2 || Math.abs(after.std - before.std) > 2, `평균 ${f3(before.mean)} → ${f3(after.mean)} 표준편차 ${f3(before.std)} → ${f3(after.std)}`)
    await page.screenshot({ path: path.join(L.OUT, '50-build-raw-auto.png') })
    await page.keyboard.press('Control+z')
    await page.waitForTimeout(600)
    const undo = await stats()
    check('빌드: Ctrl+Z 로 되돌아감', Math.abs(undo.mean - before.mean) < 0.6, f3(undo.mean))
    check('빌드: 바깥 요청 없음', outside.length === 0, outside.slice(0, 3).join(' '))
    check('빌드: 4xx · 5xx 없음', bad.length === 0, bad.slice(0, 3).join(' '))
  } catch (e) {
    check('흐름 중단', false, String(e && e.stack ? e.stack : e).slice(0, 600))
    await page.screenshot({ path: path.join(L.OUT, '50-build-fail.png') }).catch(() => {})
  }
  const ok = L.summary(errors)
  await browser.close()
  process.exit(ok ? 0 : 1)
})()
