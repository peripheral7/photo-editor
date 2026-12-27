// node tests/geo/run.cjs <NEF> — 도로 사진(5.NEF)을 두 값으로 그려 tests/out/geo/ 에 남긴다
const { chromium } = require('playwright')
const fs = require('node:fs')
const path = require('node:path')
const file = process.argv[2]
const OUT = path.join(__dirname, '../out/geo')
// 계약서 8-5 의 기준선(1339 × 2005 미리보기 화소): 세로 3(아파트 모서리) · 가로 2(횡단보도)
const PW = 1339
const PH = 2005
const LINES = [
  [50, 250, 98, 505],
  [25, 465, 62, 615],
  [95, 665, 130, 845],
  [665, 1100, 1240, 1045],
  [680, 1250, 1250, 1180],
].map(([a, b, c, d]) => [a / PW, b / PH, c / PW, d / PH])
const JOBS = [
  ['0-original', { straighten: 0, vertical: 0, crop: 'frame' }],
  ['1-level-7.15', { straighten: 7.15, vertical: 0, crop: 'frame' }],
  ['2-auto-s7.15-v2.5', { straighten: 7.15, vertical: 2.5, crop: 'frame' }],
  ['3-full-s6.67-v15.84', { straighten: 6.67, vertical: 15.84, crop: 'frame' }],
  ['4-wrong-sign-s6.67-v-15.84', { straighten: 6.67, vertical: -15.84, crop: 'frame' }],
  ['5-view-s7.15-v2.5', { straighten: 7.15, vertical: 2.5, crop: 'view' }],
  ['6-view-s6.67-v15.84', { straighten: 6.67, vertical: 15.84, crop: 'view' }],
]
;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
  const pg = await b.newPage({ viewport: { width: 1000, height: 700 } })
  const errs = []
  pg.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()) })
  pg.on('pageerror', (e) => errs.push('PAGEERR ' + e.message))
  await pg.goto('http://localhost:5231/tests/geo/probe.html')
  await pg.waitForFunction('window.__ready === true', null, { timeout: 60000 })
  await pg.setInputFiles('#f', file)
  try {
    console.log('open', JSON.stringify(await pg.evaluate('window.__open()')))
    for (const [name, job] of JOBS) {
      for (const withLines of [false, true]) {
        const r = await pg.evaluate((j) => window.__render(j), { ...job, exposure: 1.2, lines: withLines ? LINES : undefined })
        const f = path.join(OUT, `${name}${withLines ? '-lines' : ''}.jpg`)
        fs.writeFileSync(f, Buffer.from(r.url.split(',')[1], 'base64'))
        if (withLines) console.log(name, JSON.stringify({ size: [r.width, r.height], out: r.out, ms: r.ms, crop: r.crop, quad: r.quad, leans: r.leans }))
      }
    }
  } catch (e) { console.log('FAIL', e.message) }
  console.log('errors', errs.slice(0, 10))
  await b.close()
})()
