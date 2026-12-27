// 가리기 쌓기(scene.jpg): 붙은 · 겹친 네모, 메우기 범위, 세기 바닥, 작은 그림
//   REDACT_URL=http://localhost:5331/ node tests/redact/stack.cjs
const { T, inject, openRedact, settled, exportShot, diffShots } = require('./lib.cjs')
const L = require('../integrate/lib.cjs')

const SOLID = { x: 0.3, y: 0.3, w: 0.2, h: 0.2 }
const add = (page, box, mode, extra = {}) =>
  page.evaluate(
    ({ box, mode, extra }) => {
      window.__rd.useRedact.setState({ mode, activeId: null })
      const id = window.__rd.redact.add(box)
      if (Object.keys(extra).length > 0) window.__rd.redact.update(id, extra, { commit: true })
      return id
    },
    { box, mode, extra },
  )
const clear = (page) =>
  page.evaluate(() => {
    const s = window.__editor.getState()
    s.update((p) => ({ ...p, redact: [] }))
    s.commit({ ko: '비움', en: 'clear' })
  })
/** 네모 안: 검정 아닌 화소 · 원본과 같은 화소 */
const inside = (page, name, box) =>
  page.evaluate(
    ({ name, box }) => {
      const C = window.__shots[name]
      const B = window.__shots.base
      const x0 = Math.ceil(box.x * C.width)
      const y0 = Math.ceil(box.y * C.height)
      const w = Math.floor((box.x + box.w) * C.width) - x0
      const h = Math.floor((box.y + box.h) * C.height) - y0
      const d = C.getContext('2d').getImageData(x0, y0, w, h).data
      const o = B.getContext('2d').getImageData(x0, y0, w, h).data
      let notBlack = 0
      let same = 0
      for (let i = 0; i < d.length; i += 4) {
        if (d[i] + d[i + 1] + d[i + 2] > 24) notBlack++
        if (d[i] === o[i] && d[i + 1] === o[i + 1] && d[i + 2] === o[i + 2]) same++
      }
      return { n: d.length / 4, notBlack, same }
    },
    { name, box },
  )

;(async () => {
  const { browser, page, errors } = await T.start(1600, 'scene')
  try {
    await inject(page)
    await exportShot(page, 'base')
    await openRedact(page)
    const cases = [
      ['아래에 붙은 메우기', { x: 0.3, y: 0.5, w: 0.2, h: 0.1 }, 'fill'],
      ['24px 띄운 메우기', { x: 0.3, y: 0.52, w: 0.2, h: 0.1 }, 'fill'],
      ['오른쪽에 붙은 메우기', { x: 0.5, y: 0.3, w: 0.1, h: 0.2 }, 'fill'],
      ['겹친 메우기', { x: 0.4, y: 0.4, w: 0.2, h: 0.2 }, 'fill'],
    ]
    for (const [name, box, mode] of cases) {
      await clear(page)
      await add(page, SOLID, 'solid')
      await add(page, box, mode)
      await settled(page)
      await exportShot(page, 'c')
      const r = await inside(page, 'c', { x: SOLID.x, y: SOLID.y, w: Math.min(SOLID.w, box.x > SOLID.x ? box.x - SOLID.x : SOLID.w), h: Math.min(SOLID.h, box.y > SOLID.y ? box.y - SOLID.y : SOLID.h) })
      L.check(`단색 + ${name}: 단색 안(겹치지 않은 곳)에 검정 아닌 화소 0`, r.notBlack === 0, JSON.stringify(r))
    }
    for (const mode of ['blur', 'mosaic']) {
      await clear(page)
      await add(page, SOLID, 'solid')
      const over = { x: 0.4, y: 0.4, w: 0.2, h: 0.2 }
      await add(page, over, mode)
      await settled(page)
      await exportShot(page, 'c')
      const whole = await inside(page, 'c', SOLID)
      // 모자이크는 고른 하늘에서 칸 평균이 우연히 원본과 같을 수 있다
      L.check(`단색 + 겹친 ${mode}: 단색 안에 원본이 남지 않는다`, whole.same < whole.n * (mode === 'mosaic' ? 0.06 : 0.001), JSON.stringify(whole))
      const keep = await inside(page, 'c', { x: 0.3, y: 0.3, w: 0.1, h: 0.2 })
      L.check(`단색 + 겹친 ${mode}: 겹치지 않은 단색은 검정`, keep.notBlack === 0, JSON.stringify(keep))
    }
    // 메우기 범위
    await clear(page)
    await add(page, SOLID, 'fill')
    await settled(page)
    await exportShot(page, 'f')
    const d = await diffShots(page, 'base', 'f', SOLID, 0)
    const short = Math.min(SOLID.w * d.w, SOLID.h * d.h)
    L.check('메우기: 네모 밖으로 짧은 변의 절반 넘게 번지지 않는다', d.far <= short * 0.5, `밖 ${d.far}px · 짧은 변 ${Math.round(short)}px · 밖에서 달라진 화소 ${d.outDiff}`)
    // 세기 바닥
    for (const mode of ['blur', 'mosaic']) {
      const box = { x: 0.655, y: 0.845, w: 0.1, h: 0.105 }
      await clear(page)
      await add(page, box, mode, { strength: 0 })
      await settled(page)
      await exportShot(page, 's0')
      const s0 = await diffShots(page, 'base', 's0', box)
      L.check(`${mode} 세기 0 도 가린다`, s0.inMean > 6, `안 평균 차 ${s0.inMean}`)
    }
    // 작은 그림
    await clear(page)
    await add(page, SOLID, 'solid')
    await settled(page)
    await page.locator('.redact-panel .tab', { hasText: '표시만' }).click()
    await page.waitForTimeout(2500)
    const thumb = await page.evaluate(async (b) => {
      const d = window.__editor.getState().current()
      const img = new Image()
      img.src = d.thumb
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.width
      c.height = img.height
      const g = c.getContext('2d')
      g.drawImage(img, 0, 0)
      return [...g.getImageData(Math.round((b.x + b.w / 2) * img.width), Math.round((b.y + b.h / 2) * img.height), 1, 1).data].slice(0, 3)
    }, SOLID)
    L.check('작은 그림은 「표시만」이어도 가린 모습', thumb[0] + thumb[1] + thumb[2] < 24, thumb.join(','))
    L.check('콘솔 오류 0', errors.length === 0, errors.slice(0, 3).join(' | '))
  } catch (e) {
    console.log('ERR', e.stack)
    process.exitCode = 1
  } finally {
    await browser.close()
  }
  L.done?.()
})()
