// 빌드 결과를 하위 경로(/sub/)에서 열어 「모델로 메우기」가 도는지: wasm 이 /sub/assets/ 에서 읽히는가
//   VITE_LAMA_URL=/__lama/lama_fp32.onnx npx vite build --outDir <임시 폴더>
//   node tests/redact/dist.cjs <임시 폴더> <모델 파일>
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require('playwright')
const [dist, model] = process.argv.slice(2)
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.txt': 'text/plain', '.svg': 'image/svg+xml' }

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0])
  let file = null
  if (url === '/__lama/lama_fp32.onnx') file = model
  else if (url.startsWith('/sub/')) file = path.join(dist, url.slice(5) || 'index.html')
  if (!file || !file.startsWith(url.startsWith('/sub/') ? dist : model) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.statusCode = 404
    res.end()
    return
  }
  res.setHeader('content-type', TYPES[path.extname(file)] || 'application/octet-stream')
  res.setHeader('content-length', String(fs.statSync(file).size))
  fs.createReadStream(file).pipe(res)
})

server.listen(0, async () => {
  const port = server.address().port
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  const reqs = []
  const errors = []
  page.on('request', (r) => reqs.push(r.url()))
  page.on('requestfailed', (r) => errors.push('FAILED ' + r.url()))
  page.on('response', (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`))
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  let ok = false
  try {
    await page.goto(`http://localhost:${port}/sub/`)
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.empty .btn').first().click()])
    await chooser.setFiles(path.join(__dirname, '..', 'assets', 'scene.jpg'))
    await page.waitForSelector('#panel-tab-mask')
    await page.waitForTimeout(1500)
    await page.locator('#panel-tab-mask').click()
    await page.locator('.mask-sub .tab', { hasText: '가리기' }).click()
    const box = await page.locator('.viewport').boundingBox()
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.75)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.68, box.y + box.height * 0.85, { steps: 6 })
    await page.mouse.up()
    await page.waitForSelector('.redact-tag')
    await page.locator('.redact-panel .tab', { hasText: '모델' }).click()
    await page.locator('.redact-model .btn').click()
    await page.waitForFunction(() => [...document.querySelectorAll('.redact-panel .panel-hint')].some((el) => el.textContent.includes('모델을 쓰고 있어요')), null, { timeout: 240000 })
    const hint = await page.locator('.redact-panel .panel-hint', { hasText: '모델을 쓰고 있어요' }).innerText()
    await page.waitForFunction(() => ![...document.querySelectorAll('.redact-panel [role=status]')].some((el) => el.textContent.includes('가리는 중')), null, { timeout: 240000 })
    const wasm = reqs.filter((u) => u.endsWith('.wasm') && u.includes('ort'))
    const outside = reqs.filter((u) => !u.startsWith(`http://localhost:${port}/sub/`) && !u.startsWith('blob:') && !u.startsWith('data:') && !u.includes('/__lama/'))
    ok = wasm.length > 0 && wasm.every((u) => u.includes('/sub/assets/')) && outside.length === 0 && errors.length === 0
    console.log(JSON.stringify({ ok, hint, wasm: wasm.map((u) => u.replace(`http://localhost:${port}`, '')), outside, errors: errors.slice(0, 5) }, null, 1))
  } catch (err) {
    console.log('FAIL', String(err).slice(0, 400), errors.slice(0, 5))
  } finally {
    await browser.close()
    server.close()
    process.exit(ok ? 0 : 1)
  }
})
