// 모델과 다른 네모가 서로 기다리지 않는가 · 모델 결과를 기억하는가(scene.jpg)
//   REDACT_MODEL=…/lama_fp32.onnx VITE_LAMA_URL=/__lama/lama_fp32.onnx 로 띄운 서버에서: REDACT_URL=… node tests/redact/queue.cjs
const path = require('node:path')
const { T, inject, openRedact, settled, exportShot, hashShot } = require('./lib.cjs')
const L = require('../integrate/lib.cjs')

const A = { x: 0.62, y: 0.8, w: 0.1, h: 0.1 }
const B = { x: 0.2, y: 0.2, w: 0.1, h: 0.1 }
const C = { x: 0.4, y: 0.6, w: 0.08, h: 0.08 }
const add = (page, box, mode) =>
  page.evaluate(
    ({ box, mode }) => {
      window.__rd.useRedact.setState({ mode, activeId: null })
      return window.__rd.redact.add(box)
    },
    { box, mode },
  )
const model = (page) => page.evaluate(() => window.__rd.useRedact.getState().model.state)
const dark = (p) => p.split(',').reduce((a, v) => a + Number(v), 0) < 24
const mid = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
const screen = async (page, box) => (await T.pixels(page, await T.orientedToPage(page, [mid(box)])))[0].slice(0, 3).map((v) => Math.round(v)).join(',')
/** 그 네모 가운데가 화면에서 want(또는 !not)가 될 때까지 걸린 ms */
const until = async (page, box, ok, timeout = 120000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) {
    if (ok(await screen(page, box))) return Date.now() - t0
    await page.waitForTimeout(100)
  }
  return -1
}

;(async () => {
  const { browser, page, errors } = await T.start(1600, 'scene')
  try {
    await inject(page)
    await page.evaluate(async () => {
      for (const k of await caches.keys()) await caches.delete(k)
    })
    await openRedact(page)
    const baseA = await screen(page, A)
    // 1) 모델을 받는 중에 더한 네모
    await page.evaluate(() => window.__rd.redact.downloadModel())
    const t0 = Date.now()
    await add(page, A, 'model')
    const tA = await until(page, A, (p) => p !== baseA, 20000)
    await add(page, B, 'solid')
    const tB = await until(page, B, dark, 60000)
    const st = await model(page)
    L.check('모델을 받는 중: 모델 네모는 모델 없는 메우기로 바로 가려진다', tA >= 0 && tA < 3000, `${tA}ms`)
    L.check('모델을 받는 중: 단색 네모가 바로 가려진다', tB >= 0 && tB < 3000 && st === 'loading', `${tB}ms · 모델 ${st}`)
    await page.waitForFunction(() => window.__rd.useRedact.getState().model.state === 'ready', null, { timeout: 180000 })
    console.log(`모델 받기 + 준비 ${Date.now() - t0}ms`)
    // 2) 추론하는 중에 더한 네모
    await page.waitForFunction(() => window.__rd.useRedact.getState().busy > 0, null, { timeout: 10000 })
    await add(page, C, 'solid')
    const tC = await until(page, C, dark, 120000)
    const busy = await page.evaluate(() => window.__rd.useRedact.getState().busy)
    L.check('추론하는 중: 단색 네모가 바로 가려진다', tC >= 0 && tC < 3000 && busy > 0, `${tC}ms · 계산 중 ${busy}`)
    const t1 = Date.now()
    await settled(page, 300000)
    const inferMs = await page.evaluate(() => window.__rd.useRedact.getState().timing.inferMs)
    console.log(`모델 결과까지 ${Date.now() - t1}ms · 추론 ${Math.round(inferMs)}ms`)
    await exportShot(page, 'one')
    const h1 = await hashShot(page, 'one')
    // 3) 다른 사진에 갔다 오기
    const id1 = await page.evaluate(() => window.__editor.getState().currentId)
    await L.openFiles(page, [path.join(L.ASSETS, 'scene.png')])
    await page.waitForTimeout(500)
    await page.evaluate((id) => window.__editor.getState().selectDoc(id), id1)
    const t2 = Date.now()
    await page.waitForFunction((id) => {
      const s = window.__editor.getState()
      return s.shownId === id && s.docs.find((d) => d.id === id).status === 'ready'
    }, id1)
    const tBack = await until(page, B, dark, 120000)
    await settled(page, 300000)
    const back = Date.now() - t2
    await exportShot(page, 'two')
    const h2 = await hashShot(page, 'two')
    L.check('갔다 오면 다시 계산하지 않는다', back < 5000 && h1 === h2, `돌아와 다 덮이기까지 ${back}ms(단색 ${tBack}ms) · 같은 화소 ${h1 === h2}`)
    L.check('콘솔 오류 0', errors.length === 0, errors.slice(0, 3).join(' | '))
  } catch (e) {
    console.log('ERR', e.stack)
    process.exitCode = 1
  } finally {
    await browser.close()
  }
})()
