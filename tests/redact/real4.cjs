// 실사진(6.NEF): 나눠 가린 간판(단색 위 + 메우기 아래) · 메우기 범위 · 5 · 10 · 12번 조각
//   REDACT_URL=… node tests/redact/real4.cjs [fill|model]
const path = require('node:path')
const fs = require('node:fs')
const { T, inject, openRedact, settled, exportShot, diffShots, saveCrop } = require('./lib.cjs')
const L = require('../integrate/lib.cjs')
const OUT = path.join(T.ROOT, 'tests', 'out', 'fix4')
const BOXES = JSON.parse(fs.readFileSync(process.env.REDACT_BOXES || 'tests/assets/big/boxes.json', 'utf8'))
const mode = process.argv[2] || 'fill'
const add = (page, box, mode) =>
  page.evaluate(
    ({ box, mode }) => {
      window.__rd.useRedact.setState({ mode, activeId: null })
      return window.__rd.redact.add(box)
    },
    { box, mode },
  )
const clear = (page) =>
  page.evaluate(() => {
    const s = window.__editor.getState()
    s.update((p) => ({ ...p, redact: [] }))
    s.commit({ ko: '비움', en: 'clear' })
  })

;(async () => {
  T.FILES.six = path.join(T.ASSETS, 'big', 'set', '6.NEF')
  const { browser, page, errors } = await T.start(1600, 'six')
  try {
    await inject(page)
    const size = await page.evaluate(() => {
      const d = window.__editor.getState().current()
      return { w: d.width, h: d.height }
    })
    const H = (2000 * size.h) / size.w
    const boxOf = (n) => {
      const b = BOXES.find((q) => q.n === n).box
      return { x: b[0] / 2000, y: b[1] / H, w: (b[2] - b[0]) / 2000, h: (b[3] - b[1]) / H }
    }
    await exportShot(page, 'base')
    await openRedact(page)
    if (mode === 'model') {
      await page.evaluate(() => window.__rd.redact.downloadModel())
      await page.waitForFunction(() => window.__rd.useRedact.getState().model.state === 'ready', null, { timeout: 120000 })
    }
    if (mode === 'fill') {
      const full = boxOf(4)
      const top = { ...full, h: full.h / 2 }
      const bot = { ...full, y: full.y + full.h / 2, h: full.h / 2 }
      const notBlack = (name, inset = 0) =>
        page.evaluate(
          ({ name, box, inset }) => {
            const C = window.__shots[name]
            const x0 = Math.ceil(box.x * C.width) + inset
            const y0 = Math.ceil(box.y * C.height) + inset
            const w = Math.floor((box.x + box.w) * C.width) - inset - x0
            const h = Math.floor((box.y + box.h) * C.height) - inset - y0
            const d = C.getContext('2d').getImageData(x0, y0, w, h).data
            let nb = 0
            for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 24) nb++
            return { n: d.length / 4, notBlack: nb }
          },
          { name, box: top, inset },
        )
      await add(page, top, 'solid')
      await settled(page)
      await exportShot(page, 'solidOnly')
      const alone = await notBlack('solidOnly')
      await add(page, bot, 'fill')
      await settled(page)
      await exportShot(page, 'split')
      await saveCrop(page, 'base', full, path.join(OUT, 'split-base.png'), 0.6)
      await saveCrop(page, 'split', full, path.join(OUT, 'split-after.png'), 0.6)
      const r = await notBlack('split')
      const inner = await notBlack('split', 3)
      // 가장자리 화소는 단색만 있을 때도 보정(선명하게 · 노이즈)이 옆 화소를 섞어 조금 밝다 — 3화소 안쪽은 다 검정이어야 한다
      L.check('나눠 가린 간판: 단색 안이 드러나지 않는다', inner.notBlack === 0 && r.notBlack < r.n * 0.03, `3화소 안쪽 ${inner.notBlack} / ${inner.n} · 가장자리 포함 ${r.notBlack}(단색만일 때 ${alone.notBlack}) / ${r.n}`)
      const d = await diffShots(page, 'base', 'split', full, 0)
      L.check('나눠 가린 간판: 메우기가 네모 밖 110px 넘게 번지지 않는다', d.far <= 110, `밖 ${d.far}px · 달라진 화소 ${d.outDiff}`)
      await clear(page)
    }
    const ns = [5, 10, 12]
    const t0 = Date.now()
    for (const n of ns) await add(page, boxOf(n), mode)
    await settled(page, 400000)
    console.log(`${mode} 3곳 ${Date.now() - t0}ms`)
    await exportShot(page, mode)
    for (const n of ns) {
      await saveCrop(page, 'base', boxOf(n), path.join(OUT, `box${n}-base.png`), 1.0, 160)
      await saveCrop(page, mode, boxOf(n), path.join(OUT, `box${n}-${mode}.png`), 1.0, 160)
      const d = await diffShots(page, 'base', mode, boxOf(n), 0)
      console.log(`box ${n}: 밖 ${d.far}px · 안 평균 차 ${d.inMean} · 밖에서 달라진 화소 ${d.outDiff}`)
    }
    L.check('콘솔 오류 0', errors.length === 0, errors.slice(0, 3).join(' | '))
  } catch (e) {
    console.log('ERR', e.stack)
    process.exitCode = 1
  } finally {
    await browser.close()
  }
})()
