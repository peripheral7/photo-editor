// 시험 도우미: vite 개발 서버 + 헤드리스 Chromium(Playwright, 전역 설치)을 띄워 시험 페이지를 연다
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const here = dirname(fileURLToPath(import.meta.url))
export const ROOT = resolve(here, '../..')
export const OUT = join(ROOT, 'tests/out/engine')

/** Playwright 가 없으면 null(브라우저 시험을 건너뛴다) */
export function loadPlaywright() {
  try {
    return createRequire(import.meta.url)('playwright')
  } catch {
    return null
  }
}

export async function openSession() {
  const pw = loadPlaywright()
  if (!pw) throw new Error('playwright 가 없다')
  const server = await createServer({
    root: ROOT,
    cacheDir: join(ROOT, 'node_modules/.vite-engine'),
    logLevel: 'error',
    server: { port: 5192, strictPort: false, host: '127.0.0.1', hmr: false, watch: null },
  })
  await server.listen()
  const addr = server.httpServer?.address()
  const port = addr && typeof addr === 'object' ? addr.port : 5192
  const browser = await pw.chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e.message ?? e)))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto(`http://127.0.0.1:${port}/tests/engine/index.html`)
  await page.waitForFunction('!!window.S', undefined, { timeout: 60000 })
  await page.evaluate('window.E.boot()')
  return {
    /** window.S.<name>() 을 돌려 결과를 받는다 */
    run: (name, args = '') => page.evaluate(`window.S.${name}(${args})`),
    errors,
    close: async () => {
      await browser.close()
      await server.close()
    },
  }
}

export function savePng(name, dataUrl) {
  mkdirSync(OUT, { recursive: true })
  const file = join(OUT, `${name}.png`)
  writeFileSync(file, Buffer.from(dataUrl.split(',')[1], 'base64'))
  return file
}

export function saveJson(name, value) {
  mkdirSync(OUT, { recursive: true })
  const file = join(OUT, `${name}.json`)
  writeFileSync(file, JSON.stringify(value, null, 1))
  return file
}
