// 가리기 흐름(scene.jpg): 표시 → 방식마다 가린 모습 → 표시만 → 실행 취소 → 내보내기 화소 비교 → 돌리기 → 이어서 편집
//   node node_modules/.bin/vite --config tests/redact/vite.config.ts   →   node tests/redact/flow.cjs
const path = require('node:path')
const { T, OUT, inject, openRedact, settled, exportShot, diffShots, saveCrop, state, hashShot } = require('./lib.cjs')
const L = require('../integrate/lib.cjs')

const BOX = { x: 0.655, y: 0.845, w: 0.1, h: 0.105 }
const MOVE = { x: -0.3, y: -0.2 }

;(async () => {
  const { browser, page, errors } = await T.start(1600, 'scene')
  try {
    await inject(page)
    await exportShot(page, 'base')
    await openRedact(page)
    L.check('그리기가 켜져 있다(빈 목록)', (await state(page)).rd.drawing)
    const [a, b] = await T.orientedToPage(page, [{ x: BOX.x, y: BOX.y }, { x: BOX.x + BOX.w, y: BOX.y + BOX.h }])
    await T.drag(page, a, b, { steps: 8 })
    await settled(page)
    let st = await state(page)
    const it = st.redact[0]
    L.check('네모 하나가 편집값에 들어갔다', st.redact.length === 1 && it.mode === 'fill' && Math.abs(it.x - BOX.x) < 0.01 && Math.abs(it.w - BOX.w) < 0.01, JSON.stringify(it && { x: it.x.toFixed(3), y: it.y.toFixed(3), w: it.w.toFixed(3), h: it.h.toFixed(3) }))
    L.check('기록 한 칸', st.label === '가릴 곳 더하기', st.label)
    await page.screenshot({ path: path.join(OUT, 'scene-1600-fill.png') })
    const box = { x: it.x, y: it.y, w: it.w, h: it.h }
    for (const mode of ['fill', 'blur', 'mosaic', 'solid', 'model']) {
      await page.locator('.redact-panel .tab', { hasText: { fill: '메우기', blur: '흐림', mosaic: '모자이크', solid: '단색', model: '모델' }[mode] }).click()
      await settled(page)
      const t = await exportShot(page, mode)
      const d = await diffShots(page, 'base', mode, box, mode === 'fill' || mode === 'model' ? 200 : 0)
      // 메우기는 네모 둘레(번진 빛 · 경계 섞기)도 바뀐다 — 그 밖은 그대로여야 한다
      L.check(`${mode}: 가린 자리가 바뀌고 밖은 그대로`, d.inMean > 3 && d.outDiff === 0, `안 평균 차 ${d.inMean} · 안에서 그대로인 화소 ${d.inSame} · 밖에서 달라진 화소 ${d.outDiff} · 내보내기 ${Math.round(t.ms)}ms`)
      await saveCrop(page, mode, box, path.join(OUT, `scene-export-${mode}.png`), 1.2)
      await page.screenshot({ path: path.join(OUT, `scene-1600-${mode}.png`) })
    }
    st = await state(page)
    L.check('모델이 없으면 모델 없이 메운다', st.rd.model.state !== 'ready' && st.redact[0].mode === 'model', st.rd.model.state)
    // 화면 = 파일: 화면 캔버스의 네모 가운데가 내보낸 것과 같은가(맞춤 화면이라 근사)
    await page.locator('.redact-panel .tab', { hasText: '단색' }).click()
    await settled(page)
    const mid = await T.orientedToPage(page, [{ x: box.x + box.w / 2, y: box.y + box.h / 2 }])
    let px = (await T.pixels(page, mid))[0]
    L.check('화면에도 가려져 보인다(단색 검정)', px[0] < 8 && px[1] < 8 && px[2] < 8, px.map((v) => Math.round(v)).join(','))
    // 표시만 보기: 화면은 원본, 내보내기는 가려짐
    await page.locator('.redact-panel .tab', { hasText: '표시만' }).click()
    await settled(page)
    px = (await T.pixels(page, mid))[0]
    L.check('표시만 보기: 화면 화소는 원본', px[0] + px[1] + px[2] > 40, px.map((v) => Math.round(v)).join(','))
    await page.screenshot({ path: path.join(OUT, 'scene-1600-marks.png') })
    await exportShot(page, 'marksExport')
    let d = await diffShots(page, 'solid', 'marksExport', box)
    L.check('표시만 보기여도 내보낸 파일은 가려진다', d.inMean === 0 && d.outDiff === 0, JSON.stringify(d))
    await settled(page)
    px = (await T.pixels(page, mid))[0]
    L.check('내보낸 뒤 화면은 다시 표시만', px[0] + px[1] + px[2] > 40)
    await page.locator('.redact-panel .tab', { hasText: '가린 모습' }).click()
    await settled(page)
    // 끄기 → 원본과 같음
    await page.locator('.redact-panel .panel-list-item .icon-btn').first().click()
    await settled(page)
    await exportShot(page, 'off')
    d = await diffShots(page, 'base', 'off', { x: 0, y: 0, w: 0, h: 0 })
    L.check('끄면 원본과 화소가 같다', d.outDiff === 0, `달라진 화소 ${d.outDiff}`)
    await page.locator('.redact-panel .panel-list-item .icon-btn').first().click()
    await settled(page)
    // 옮기기: 네모 안을 끌면 따라간다
    const [c0, c1] = await T.orientedToPage(page, [{ x: box.x + box.w / 2, y: box.y + box.h / 2 }, { x: box.x + box.w / 2 + MOVE.x, y: box.y + box.h / 2 + MOVE.y }])
    await T.drag(page, c0, c1, { steps: 6 })
    await settled(page)
    st = await state(page)
    L.check('옮기기', Math.abs(st.redact[0].x - (box.x + MOVE.x)) < 0.01 && Math.abs(st.redact[0].y - (box.y + MOVE.y)) < 0.01 && st.label === '가릴 곳 옮기기', `${st.redact[0].x.toFixed(3)},${st.redact[0].y.toFixed(3)} ${st.label}`)
    await exportShot(page, 'moved')
    d = await diffShots(page, 'base', 'moved', { ...box, x: box.x + MOVE.x, y: box.y + MOVE.y })
    L.check('옮긴 자리가 가려지고 옛 자리는 원본', d.inMean > 3 && d.outDiff === 0, JSON.stringify(d))
    // 크기: 오른쪽 아래 귀
    const m = st.redact[0]
    const [g0, g1] = await T.orientedToPage(page, [{ x: m.x + m.w, y: m.y + m.h }, { x: m.x + m.w + 0.05, y: m.y + m.h + 0.05 }])
    await T.drag(page, g0, g1, { steps: 6 })
    await settled(page)
    st = await state(page)
    L.check('크기 바꾸기', Math.abs(st.redact[0].w - (m.w + 0.05)) < 0.01 && Math.abs(st.redact[0].h - (m.h + 0.05)) < 0.01, `${st.redact[0].w.toFixed(3)} × ${st.redact[0].h.toFixed(3)}`)
    // 실행 취소를 끝까지 → 원본
    for (let i = 0; i < 12; i++) await page.keyboard.press('Control+z')
    await settled(page)
    st = await state(page)
    await exportShot(page, 'undone')
    d = await diffShots(page, 'base', 'undone', { x: 0, y: 0, w: 0, h: 0 })
    L.check('실행 취소 끝까지: 가리기 없음 · 원본과 화소 같음', st.redact.length === 0 && d.outDiff === 0, `목록 ${st.redact.length} · 달라진 화소 ${d.outDiff}`)
    // 다시 실행 → 네모가 돌아온다. 그다음 90도 돌려도 같은 화소가 가려진다
    for (let i = 0; i < 12; i++) await page.keyboard.press('Control+Shift+z')
    await settled(page)
    st = await state(page)
    L.check('다시 실행', st.redact.length === 1)
    await exportShot(page, 'redo')
    await page.evaluate(() => window.__editor.getState().rotate90(1))
    await settled(page)
    await page.evaluate(() => window.__editor.getState().rotate90(-1))
    await settled(page)
    await exportShot(page, 'turned')
    const sumBefore = await hashShot(page, 'turned')
    d = await diffShots(page, 'redo', 'turned', { x: 0, y: 0, w: 0, h: 0 })
    const st2 = await state(page)
    L.check('돌렸다 되돌려도 같은 자리', d.outDiff === 0 && Math.abs(st2.redact[0].x - st.redact[0].x) < 1e-9, `달라진 화소 ${d.outDiff}`)
    // 자르기 · 기울임이 바뀌어도 그림에 붙어 간다: 기울인 결과에서 네모 가운데가 가려져 있다
    await page.evaluate(() => {
      const s = window.__editor.getState()
      s.update((p) => ({ ...p, geometry: { ...p.geometry, straighten: 7, crop: { x: 0.15, y: 0.15, w: 0.7, h: 0.7 } } }))
      s.commit('시험')
    })
    await settled(page)
    const r0 = st2.redact[0]
    const cen = await T.orientedToPage(page, [{ x: r0.x + r0.w / 2, y: r0.y + r0.h / 2 }])
    px = (await T.pixels(page, cen))[0]
    L.check('기울임 · 자르기 뒤에도 그 자리가 가려져 있다(단색 검정)', px[0] < 8 && px[1] < 8 && px[2] < 8, px.map((v) => Math.round(v)).join(','))
    await page.screenshot({ path: path.join(OUT, 'scene-1600-tilted.png') })
    await page.keyboard.press('Control+z')
    // 이어서 편집: 새로 고치고 같은 파일을 열면 가리기가 남아 있다
    await page.waitForTimeout(1200)
    await page.reload()
    await page.waitForSelector('.empty, .viewport')
    await L.openFiles(page, [T.FILES.scene])
    await inject(page)
    await settled(page)
    st = await state(page)
    L.check('이어서 편집: 가리기가 저장돼 있다', st.redact.length === 1 && st.redact[0].mode === 'solid', JSON.stringify(st.redact.map((x) => x.mode)))
    await exportShot(page, 'reopened')
    const sumAfter = await hashShot(page, 'reopened')
    L.check('다시 연 뒤에도 같은 화소가 가려진다', sumBefore === sumAfter, `${sumBefore} / ${sumAfter}`)
    L.check('콘솔 오류 없음', errors.length === 0, errors.slice(0, 3).join(' | '))
  } catch (err) {
    L.check('흐름 끝까지', false, String(err && err.stack ? err.stack.split('\n').slice(0, 4).join(' ') : err))
  } finally {
    await browser.close()
  }
  const bad = L.results.filter((r) => !r.ok)
  console.log(`${L.results.length - bad.length}/${L.results.length} 통과`)
  process.exit(bad.length ? 1 : 0)
})()
