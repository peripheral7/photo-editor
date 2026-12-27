// 편집값 조합을 한 장에 모아 본다(눈으로 확인용)
//   node tests/integrate/sheet.cjs <파일> <이름> '<cells json>' [긴 변] [열 수]
//   cells: [{ "label": "…", "patch": {…}, "look": "id", "auto": "컨셉", "strength": 100, "base": "none" }]
//   'looks' · 'auto' 를 주면 필터 전부 · 컨셉 전부
const path = require('node:path')
const L = require('./lib.cjs')
const URL = process.env.INT_URL || 'http://localhost:5195/'

;(async () => {
  const [file, name, spec, edge = '300', cols = '7'] = process.argv.slice(2)
  const { browser, page, errors } = await L.boot(URL)
  await L.openFiles(page, [path.resolve(file)], { timeout: 180000 })
  let cells
  if (spec === 'looks') cells = [{ label: '원본' }, ...(await page.evaluate(() => window.__int.LOOKS.map((l) => ({ label: l.name.ko, look: l.id }))))]
  else if (spec === 'auto') cells = [{ label: '원본' }, ...(await page.evaluate(() => window.__int.AUTO_CONCEPTS.map((c) => ({ label: c.name.ko, auto: c.id }))))]
  else cells = JSON.parse(spec)
  console.log(await L.contactSheet(page, name, cells, { edge: +edge, cols: +cols }))
  if (errors.length) console.log(errors)
  await browser.close()
})()
