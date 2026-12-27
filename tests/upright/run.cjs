// node tests/upright/run.cjs <사진...> — 사진마다 자동 반듯하게 결과와 찾은 선을 tests/out/upright/ 에 남기고 표를 찍는다
//   먼저: node node_modules/.bin/vite --config tests/upright/vite.config.ts
//   UPRIGHT_EXPOSURE=1.5 로 밝기를 올린 그림에서도 본다
const { chromium } = require('playwright')
const fs = require('node:fs')
const path = require('node:path')
const files = process.argv.slice(2)
const OUT = path.join(__dirname, '../out/upright')
const URL = process.env.UPRIGHT_URL || 'http://localhost:5236/tests/upright/probe.html'
const exposure = Number(process.env.UPRIGHT_EXPOSURE || 0)
const tag = exposure ? `-ev${exposure}` : ''
// 도로 사진 기준선(계약서 8-5, 1339 × 2005 화소)
const PW = 1339
const PH = 2005
const ROAD = [
  [50, 250, 98, 505, 'v'],
  [25, 465, 62, 615, 'v'],
  [95, 665, 130, 845, 'v'],
  [665, 1100, 1240, 1045, 'h'],
  [680, 1250, 1250, 1180, 'h'],
].map(([a, b, c, d, kind]) => ({ x0: a / PW, y0: b / PH, x1: c / PW, y1: d / PH, kind }))
;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
  const errs = []
  for (const file of files) {
    const pg = await b.newPage({ viewport: { width: 1000, height: 700 } })
    pg.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()) })
    pg.on('pageerror', (e) => errs.push('PAGEERR ' + e.message))
    const name = path.basename(file).replace(/\.[^.]+$/, '')
    try {
      await pg.goto(URL)
      await pg.waitForFunction('window.__ready === true', null, { timeout: 60000 })
      await pg.setInputFiles('#f', file)
      await pg.evaluate('window.__open()')
      const r = await pg.evaluate((j) => window.__run(j), { exposure, guides: name === '5' ? ROAD : undefined })
      for (const k of ['lines', 'before', 'auto', 'full', 'guides']) {
        const url = r[k + 'Url']
        delete r[k + 'Url']
        if (url) fs.writeFileSync(path.join(OUT, `${name}${tag}-${k}.jpg`), Buffer.from(url.split(',')[1], 'base64'))
      }
      console.log(name, JSON.stringify(r))
    } catch (e) { console.log(name, 'FAIL', e.message) }
    await pg.close()
  }
  console.log('errors', errs.slice(0, 10))
  await b.close()
})()
