// 3차 RAW 확인 — 진짜 RAW 를 엔진 시험 페이지에서 풀어 그림 · 수치를 tests/out/rawq3/ 에 남긴다(헤드리스 Chromium = 소프트웨어 GL)
//   node tests/rawq3/run.mjs <작업 파일.mjs> [꼬리표]
// 작업 파일은 `export default async (ctx) => {...}` — ctx.ev(식) · ctx.png(이름, dataUrl) · ctx.json(이름, 값) · ctx.setFile(경로)
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createServer } from 'vite'
import { OUT, ROOT } from './paths.mjs'

{
  const task = process.argv[2]
  const tag = process.argv[3] ?? ''
  if (!task) {
    console.error('작업 파일을 주세요')
    process.exit(2)
  }
  const pw = createRequire(import.meta.url)('playwright')
  mkdirSync(OUT, { recursive: true })
  const server = await createServer({
    root: ROOT,
    cacheDir: join(ROOT, 'node_modules/.vite-rawq3'),
    logLevel: 'error',
    worker: { format: 'es' },
    optimizeDeps: { exclude: ['libraw-wasm'] },
    server: { port: 5396, strictPort: false, host: '127.0.0.1', hmr: false, watch: null },
  })
  await server.listen()
  const addr = server.httpServer?.address()
  const port = addr && typeof addr === 'object' ? addr.port : 5296
  const browser = await pw.chromium.launch()
  let code = 0
  try {
    const page = await browser.newPage({ viewport: { width: 1700, height: 1100 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e.message ?? e)))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
      else if (m.text().startsWith('RAWQ3')) console.log(m.text())
    })
    const open = async () => {
      await page.goto(`http://127.0.0.1:${port}/tests/engine/index.html`)
      await page.waitForFunction('!!window.S', undefined, { timeout: 90000 })
      await page.evaluate('window.E.boot()')
    }
    await open()
    const name = (n) => (tag ? `${n}-${tag}` : n)
    const ctx = {
      page,
      tag,
      out: OUT,
      open,
      errors,
      ev: (expr) => page.evaluate(expr),
      setFile: (path) => page.setInputFiles('#file', path),
      png: (n, url) => {
        const file = join(OUT, `${name(n)}.png`)
        writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'))
        return file
      },
      json: (n, v) => {
        const file = join(OUT, `${name(n)}.json`)
        writeFileSync(file, JSON.stringify(v, null, 1))
        return file
      },
    }
    const mod = await import(pathToFileURL(resolve(task)).href)
    await mod.default(ctx)
    if (errors.length) console.log('page errors', errors.slice(0, 8))
  } catch (e) {
    console.error('FAIL', e)
    code = 1
  } finally {
    await browser.close()
    await server.close()
  }
  process.exit(code)
}
