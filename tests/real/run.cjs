const { chromium } = require('playwright')
const file = process.argv[2]
;(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
  const pg = await b.newPage({ viewport: { width: 1520, height: 1040 } })
  const errs = []
  pg.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()) })
  pg.on('pageerror', (e) => errs.push('PAGEERR ' + e.message))
  await pg.goto('http://localhost:5199/tests/real/probe.html')
  await pg.waitForFunction('window.__ready === true', null, { timeout: 60000 })
  await pg.setInputFiles('#f', file)
  const shot = (n) => pg.locator('#c').screenshot({ path: `tests/out/real/${n}.png` })
  try {
    const r = await pg.evaluate('window.__open()')
    console.log(JSON.stringify(r, null, 1))
    await shot('01-default')
    for (const [n, fn] of [['02-exp-2', 'p.light.exposure=-2'], ['03-hl-100', 'p.light.highlights=-100'], ['04-sh+100', 'p.light.shadows=100'], ['05-exp+2', 'p.light.exposure=2'], ['06-warm', 'p.wb.temp=40'], ['07-none', "p.profile.base='none'"]]) { await pg.evaluate(`window.__set(${JSON.stringify(fn)})`); await shot(n) }
    const cs = await pg.evaluate('window.__concepts()')
    console.log('concepts', cs.join(','))
    for (const c of cs.slice(0, 4)) { const patch = await pg.evaluate(`window.__auto(${JSON.stringify(c)})`); console.log('auto', c, JSON.stringify(patch).slice(0, 400)); await shot('10-auto-' + c) }
    console.log('frame ms', await pg.evaluate('window.__time(10)'))
    console.log('full', JSON.stringify(await pg.evaluate('window.__full()')))
  } catch (e) { console.log('FAIL', e.message) }
  console.log('log', JSON.stringify(await pg.evaluate('window.__log')).slice(0, 600))
  console.log('errors', errs.slice(0, 10))
  await b.close()
})()
