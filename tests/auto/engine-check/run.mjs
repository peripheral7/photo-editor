// 자동조정 × 엔진 맞춰 보기 실행: node tests/auto/engine-check/run.mjs  (photo 폴더에서)
// vite 를 띄우고 헤드리스 Chromium 으로 페이지를 돌려 표와 그림(tests/out/auto/)을 남긴다
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const PORT = 5197
const OUT = 'tests/out/auto'
const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

mkdirSync(OUT, { recursive: true })
const vite = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { env: { ...process.env, PHOTO_VITE_CACHE: 'node_modules/.vite-auto' }, stdio: ['ignore', 'pipe', 'pipe'] })
let log = ''
vite.stdout.on('data', (d) => (log += d))
vite.stderr.on('data', (d) => (log += d))

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const f = (x) => x.toFixed(2)
let code = 0
try {
  for (let i = 0; i < 60 && !log.includes('Local'); i++) await wait(250)
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } })
  const errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(`http://localhost:${PORT}/tests/auto/engine-check/index.html`)
  await page.waitForFunction(() => typeof window.runCheck === 'function', null, { timeout: 60000 })
  const res = await page.evaluate(() => window.runCheck())
  await page.locator('#sheet').screenshot({ path: `${OUT}/engine-check.png` })
  await browser.close()
  writeFileSync(`${OUT}/engine-check.json`, JSON.stringify(res, null, 2))
  console.log('caps', JSON.stringify(res.caps))
  let worst = 0
  let sum = 0
  let cnt = 0
  for (const r of res.rows) {
    const l = r.patch.light
    const e0 = Math.abs(r.before.p50 - r.model0.p50)
    const e1 = Math.abs(r.after.p50 - r.model1.p50)
    for (const k of ['p05', 'p50', 'p95']) {
      const e = Math.abs(r.after[k] - r.model1[k])
      worst = Math.max(worst, e)
      sum += e
      cnt++
    }
    console.log(
      `${r.name.padEnd(16)} ev ${f(l.exposure).padStart(5)} c ${String(l.contrast).padStart(3)} hl ${String(l.highlights).padStart(4)} sh ${String(l.shadows).padStart(3)} w ${String(l.whites).padStart(3)} b ${String(l.blacks).padStart(4)} wb ${r.patch.wb.temp}/${r.patch.wb.tint} dh ${r.patch.presence.dehaze}` +
        ` | 엔진 p05/p50/p95 ${f(r.before.p05)}/${f(r.before.p50)}/${f(r.before.p95)} → ${f(r.after.p05)}/${f(r.after.p50)}/${f(r.after.p95)} clip ${f(r.after.clip)}` +
        ` | 모델 → ${f(r.model1.p05)}/${f(r.model1.p50)}/${f(r.model1.p95)} | p50 어긋남 전 ${f(e0)} 후 ${f(e1)}`,
    )
  }
  console.log(`모델 − 엔진(보정 뒤 p05 · p50 · p95): 평균 ${(sum / cnt).toFixed(3)}, 가장 큰 값 ${worst.toFixed(3)}`)
  if (errors.length) console.log('콘솔 오류:', errors.slice(0, 5))
} catch (e) {
  console.error('실패', e, '\n', log.slice(-2000))
  code = 1
} finally {
  vite.kill()
}
process.exit(code)
