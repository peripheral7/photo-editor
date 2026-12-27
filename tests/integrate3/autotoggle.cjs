// 9-7 자동조정 체크: 켬/끔 · 기억 · 단축키 · 위 띠 · 실행 취소 · 다른 편집이 남는지
//   node tests/integrate3/autotoggle.cjs [scene|5]
const path = require('node:path')
process.env.TOOLS_URL = process.env.INT3_URL || 'http://localhost:5313/'
const T = require('../tools/lib.cjs')
const { check } = T
const key = process.argv[2] || 'scene'
T.FILES['5'] = path.join(T.ASSETS, 'big', 'set', '5.NEF')

;(async () => {
  const { browser, page, errors } = await T.start(1600, key)
  const st = () =>
    page.evaluate(() => {
      const d = window.__editor.getState().current()
      return { auto: d.auto.concept, strength: d.auto.strength, hl: d.history.length, hi: d.historyIndex, p: JSON.stringify(d.params), grain: d.params.effects.grain, look: d.params.look.id, crop: d.params.geometry.crop, label: d.history[d.historyIndex].label.ko }
    })
  // 화면 캔버스 해시 + 다음 프레임까지 걸린 시간
  const frame = () =>
    page.evaluate(async () => {
      const s = window.__editor.getState()
      const img = s.getRenderer().renderThumb(s.resolved(), 256)
      let h = 0
      for (let i = 0; i < img.data.length; i += 1) h = (h * 31 + img.data[i]) | 0
      return h
    })
  // 체크를 누른 뒤 화면이 바뀔 때까지(ms)
  const timed = (fn) =>
    page.evaluate(async (src) => {
      const s = window.__editor.getState()
      const r = s.getRenderer()
      const t0 = performance.now()
      await new Function(`return (${src})()`)()
      await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))
      r.renderNow()
      return performance.now() - t0
    }, fn.toString())
  const box = page.locator('.auto-toggle input')
  const top = page.locator('.topbar-auto')
  try {
    await page.locator('#panel-tab-auto').click()
    await page.waitForTimeout(400)
    let a = await st()
    const h0 = await frame()
    check('새로 연 사진: 체크 꺼짐', a.auto === null && !(await box.isChecked()) && (await top.getAttribute('aria-pressed')) === 'false')
    const msOn = await timed(() => document.querySelector('.auto-toggle input').click())
    let b = await st()
    check('체크 → 균형, 기록 한 칸', b.auto === 'balanced' && b.hl === a.hl + 1 && (await box.isChecked()), `${b.auto} hl ${a.hl}→${b.hl} 「${b.label}」`)
    check('위 띠 표시 켜짐', (await top.getAttribute('aria-pressed')) === 'true', await top.getAttribute('aria-label'))
    const h1 = await frame()
    const msOff = await timed(() => document.querySelector('.auto-toggle input').click())
    let c = await st()
    const h2 = await frame()
    check('해제 → 걷힘 · 편집값이 걸기 전과 같음', c.auto === null && c.p === a.p && c.hl === b.hl + 1)
    check('해제 뒤 화소가 걸기 전과 같음(256 미리보기 해시)', h2 === h0, `걸기 전 ${h0} 건 뒤 ${h1} 끈 뒤 ${h2}`)
    check('켬/끔이 화면에 닿는 시간', msOn < 500 && msOff < 500, `켬 ${msOn.toFixed(0)}ms 끔 ${msOff.toFixed(0)}ms(누름 → 두 프레임 뒤 그리기 끝)`)
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
    await page.waitForTimeout(200)
    let u = await st()
    check('실행 취소 한 번 = 체크 한 번', u.auto === 'balanced' && (await box.isChecked()))
    // 카드와 같은 상태
    await page.locator('.auto-card', { hasText: '필름 느낌' }).first().click()
    await page.waitForTimeout(200)
    check('카드로 걸면 체크 켜짐 · 이름', (await st()).auto === 'film' && (await box.isChecked()) && (await page.locator('.auto-toggle-name').innerText()).includes('필름'))
    // 세기 60
    await page.evaluate(() => { const s = window.__editor.getState(); s.applyAuto('film', 60, { commit: true }) })
    await page.locator('.auto-card', { hasText: '필름 느낌' }).first().click()
    await page.waitForTimeout(200)
    check('카드를 다시 누르면 체크 꺼짐', (await st()).auto === null && !(await box.isChecked()))
    const off = await st()
    await box.check()
    await page.waitForTimeout(200)
    let d = await st()
    check('다시 체크 → 쓰던 컨셉 · 세기', d.auto === 'film' && d.strength === 60, `${d.auto} ${d.strength}`)
    // 다른 편집이 남는지: 그레인 · 필터 · 자르기
    await box.uncheck()
    await page.evaluate(() => {
      const s = window.__editor.getState()
      s.setValue('effects.grain', 33, { commit: true })
      s.setLook('land-crisp', 80)
      s.update((p) => ({ ...p, geometry: { ...p.geometry, crop: { x: 0.1, y: 0.1, w: 0.7, h: 0.7 } } }))
      s.commit('자르기')
    })
    const base = await st()
    await page.locator('#panel-tab-adjust').click()
    await page.keyboard.press('q')
    await page.waitForTimeout(200)
    let e = await st()
    check('다른 탭에서 Q → 켜짐 · 그레인 · 필터 · 자르기 남음', e.auto === 'film' && e.grain === 33 && e.crop.w === 0.7 && e.look === 'land-crisp', `필터 ${e.look} auto ${e.auto} 그레인 ${e.grain}`)
    await top.click()
    await page.waitForTimeout(200)
    e = await st()
    check('위 띠 단추 → 꺼짐 · 편집값이 켜기 전과 같음', e.auto === null && e.p === base.p)
    check('콘솔 오류 없음', errors.length === 0, errors.slice(0, 2).join(' | '))
    void off
  } catch (err) {
    check('끝까지 돎', false, String(err).slice(0, 300))
  }
  const fail = T.results.filter((r) => !r.ok)
  console.log(`\n${T.results.length - fail.length}/${T.results.length} 통과`)
  await browser.close()
  process.exit(fail.length ? 1 : 0)
})()
