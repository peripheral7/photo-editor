// 통합 흐름 확인: 열기 → 그림 → 편집 → 자동 · 필터 → 자르기 · 돌리기 → 기록 · 보기
//   node tests/integrate/flow.cjs   (INT_URL 로 주소 바꾸기)
const path = require('node:path')
const L = require('./lib.cjs')
const { check, f3 } = L
const URL = process.env.INT_URL || 'http://localhost:5195/'

;(async () => {
  const { browser, page, errors } = await L.boot(URL)
  const ed = (fn, arg) => page.evaluate(fn, arg)
  try {
    await L.shot(page, '00-empty')
    check('빈 화면', (await page.locator('.empty').count()) === 1)
    await L.openFiles(page, [path.join(L.ASSETS, 'scene.jpg')])
    let st = await L.state(page)
    check('scene.jpg 열림', st.doc.status === 'ready' && st.doc.kind === 'bitmap' && !st.doc.linear, `${st.doc.w}×${st.doc.h}`)
    const c0 = await L.canvasStats(page)
    check('캔버스에 그림(빈 화면 아님)', c0.cover > 0.2 && c0.std > 10, `덮음 ${f3(c0.cover)} 평균 ${f3(c0.mean)} 표준편차 ${f3(c0.std)}`)
    const t0 = await L.thumbStats(page)
    await L.shot(page, '01-jpg-open')

    // 노출
    await ed(() => window.__editor.getState().setValue('light.exposure', 1, { commit: true }))
    const t1 = await L.thumbStats(page)
    const c1 = await L.canvasStats(page)
    check('노출 +1 → 밝아짐', t1.mean > t0.mean + 15 && c1.mean > c0.mean + 15, `${f3(t0.mean)} → ${f3(t1.mean)}`)
    await L.shot(page, '02-jpg-exposure')
    await ed(() => window.__editor.getState().undo())
    const t1u = await L.thumbStats(page)
    check('실행 취소 → 처음 값', Math.abs(t1u.mean - t0.mean) < 0.01, f3(t1u.mean))
    await ed(() => window.__editor.getState().redo())
    const t1r = await L.thumbStats(page)
    check('다시 실행', Math.abs(t1r.mean - t1.mean) < 0.01)
    await ed(() => window.__editor.getState().undo())

    // 색온도
    await ed(() => window.__editor.getState().setValue('wb.temp', 50, { commit: true }))
    const t2 = await L.thumbStats(page)
    check('색온도 +50 → 따뜻해짐', t2.r / t2.b > (t0.r / t0.b) * 1.15, `R/B ${f3(t0.r / t0.b)} → ${f3(t2.r / t2.b)}`)
    await L.shot(page, '03-jpg-warm')
    await ed(() => window.__editor.getState().undo())

    // 필터
    const looks = await ed(() => window.__int.LOOKS.map((l) => ({ id: l.id, group: l.group, name: l.name.ko })))
    check('필터 40개 이상', looks.length >= 40, `${looks.length}개`)
    const firstFilm = looks.find((l) => l.group === 'film')
    await ed((id) => window.__editor.getState().setLook(id, 100, { commit: true }), firstFilm.id)
    const t3 = await L.thumbStats(page)
    check(`필터(${firstFilm.name}) → 화면 바뀜`, Math.abs(t3.r - t0.r) + Math.abs(t3.g - t0.g) + Math.abs(t3.b - t0.b) > 3, `rgb ${f3(t3.r)} ${f3(t3.g)} ${f3(t3.b)}`)
    await L.shot(page, '04-jpg-look')
    const mono = looks.find((l) => l.group === 'mono')
    await ed((id) => window.__editor.getState().setLook(id, 100, { commit: true }), mono.id)
    const t3m = await L.thumbStats(page)
    check(`흑백 필터(${mono.name}) → 채도 0 근처`, t3m.sat < 0.03, `채도 ${f3(t3m.sat)}`)
    await ed(() => window.__editor.getState().setLook(null, 100, { commit: true }))
    const t3n = await L.thumbStats(page)
    check('필터 끄기 → 처음 값', Math.abs(t3n.mean - t0.mean) < 0.01)

    // 자동조정
    const concepts = await ed(() => window.__int.AUTO_CONCEPTS.map((c) => c.id))
    check('자동 컨셉 10개 이상', concepts.length >= 10, concepts.join(' '))
    for (const c of ['balanced', 'vivid', 'mono', 'night']) {
      const ok = await ed((id) => window.__editor.getState().applyAuto(id, 100, { commit: true }), c)
      const ts = await L.thumbStats(page)
      const p = (await L.state(page)).doc.params
      check(`자동(${c}) 걸림`, ok, `노출 ${f3(p.light.exposure)} 대비 ${p.light.contrast} 평균 ${f3(t0.mean)} → ${f3(ts.mean)} p50 ${f3(ts.p50)} 넘침 ${f3(ts.clipHi)}`)
      await L.shot(page, `05-jpg-auto-${c}`)
    }
    await ed(() => window.__editor.getState().applyAuto(null, 100, { commit: true }))
    const t4 = await L.thumbStats(page)
    check('자동 끄기 → 처음 값', Math.abs(t4.mean - t0.mean) < 0.01, f3(t4.mean))

    // 돌리기 · 자르기
    const o0 = (await L.state(page)).out
    await ed(() => window.__editor.getState().rotate90(1))
    const o1 = (await L.state(page)).out
    const c5 = await L.canvasStats(page)
    check('90도 돌리기 → 가로세로 바뀜', o1.width === o0.height && o1.height === o0.width && c5.cover > 0.1, `${o0.width}×${o0.height} → ${o1.width}×${o1.height}`)
    await L.shot(page, '06-jpg-rotate')
    await ed(() => window.__editor.getState().undo())
    await ed(() => window.__editor.getState().setTool('crop'))
    await page.waitForTimeout(200)
    st = await L.state(page)
    check('자르기 도구 → 자르기 탭', st.tool === 'crop' && st.tab === 'crop')
    await L.shot(page, '07-jpg-crop-tool')
    await ed(() => {
      const s = window.__editor.getState()
      s.setValue('geometry.crop', { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, { commit: true, label: '자르기' })
      s.setTool('none')
    })
    await page.waitForTimeout(200)
    const o2 = (await L.state(page)).out
    check('자르기 → 결과 크기 절반', Math.abs(o2.width - o0.width / 2) <= 1 && Math.abs(o2.height - o0.height / 2) <= 1, `${o2.width}×${o2.height}`)
    const c6 = await L.canvasStats(page)
    check('자른 화면 그려짐', c6.cover > 0.2 && c6.std > 5)
    await L.shot(page, '08-jpg-cropped')
    await ed(() => window.__editor.getState().setValue('geometry.straighten', 8, { commit: true }))
    await L.shot(page, '09-jpg-straighten')
    await ed(() => {
      const s = window.__editor.getState()
      s.undo()
      s.undo()
    })

    // 확대 · 이동
    await ed(() => window.__editor.getState().zoomTo(1))
    st = await L.state(page)
    const cz = await L.canvasStats(page)
    check('100% 확대', Math.abs(st.vt.scale - st.vt.width / st.vt.width * (await ed(() => window.__editor.getState().box.dpr))) < 1e-6 && cz.cover > 0.9, `scale ${st.vt.scale} 덮음 ${f3(cz.cover)}`)
    const before = st.view
    await ed(() => window.__editor.getState().panBy(-120, -60))
    st = await L.state(page)
    check('끌어 이동', st.view.cx !== before.cx || st.view.cy !== before.cy, `cx ${f3(before.cx)} → ${f3(st.view.cx)}`)
    await L.shot(page, '10-jpg-zoom')
    await ed(() => window.__editor.getState().fitView())

    // 전후 · 나눠 보기
    await ed(() => window.__editor.getState().setValue('light.exposure', 1.5, { commit: true }))
    const ca = await L.canvasStats(page)
    await ed(() => window.__editor.getState().toggleFlag('before'))
    const cb = await L.canvasStats(page)
    check('보정 전 보기 → 원본 밝기', Math.abs(cb.mean - c0.mean) < 1 && ca.mean > cb.mean + 20, `후 ${f3(ca.mean)} 전 ${f3(cb.mean)} 원본 ${f3(c0.mean)}`)
    await ed(() => window.__editor.getState().toggleFlag('before'))
    await ed(() => window.__editor.getState().toggleFlag('split'))
    const cs = await L.canvasStats(page)
    check('나눠 보기 → 중간 밝기', cs.mean > cb.mean + 5 && cs.mean < ca.mean - 5, f3(cs.mean))
    await L.shot(page, '11-jpg-split')
    await ed(() => window.__editor.getState().toggleFlag('split'))
    await ed(() => window.__editor.getState().toggleFlag('clipWarn'))
    await L.shot(page, '12-jpg-clipwarn')
    await ed(() => window.__editor.getState().toggleFlag('clipWarn'))
    await ed(() => window.__editor.getState().undo())
    const hist = await ed(() => {
      const h = window.__editor.getState().histogram
      return h && { total: h.total, lo: h.clipLow, hi: h.clipHigh }
    })
    check('히스토그램 있음', hist && hist.total > 0, JSON.stringify(hist))
  } catch (e) {
    check('흐름 중단', false, String(e && e.stack ? e.stack : e).slice(0, 600))
  }
  const ok = L.summary(errors)
  await browser.close()
  process.exit(ok ? 0 : 1)
})()
