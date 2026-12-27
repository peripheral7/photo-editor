// 조정 탭 조작 확인: 곡선 · 색 바퀴 · 프리셋 · 키보드 · 터치 · (있으면) NEF 로 켈빈 · RAW 처음 값 · 확대 안내
//   npx vite --config tests/adjust/vite.config.ts &
//   node tests/adjust/interact.cjs
const path = require('node:path')
const fs = require('node:fs')
const { chromium } = require('playwright')

const URL = process.env.ADJUST_URL || 'http://localhost:5207/'
const OUT = path.join(__dirname, '..', 'out', 'adjust')
const SCENE = path.join(__dirname, '..', 'assets', 'scene.jpg')
const NEF = path.join(__dirname, '..', 'assets', 'big', 'MCG_4583.NEF')
const SECTIONS = ['adj-wb', 'adj-light', 'adj-curve', 'adj-color', 'adj-hsl', 'adj-grading', 'adj-mono', 'adj-texture', 'adj-detail', 'adj-effects']

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}
const near = (a, b, eps) => Math.abs(a - b) <= eps

const get = (page, p) => page.evaluate((p) => p.split('.').reduce((o, k) => o?.[k], window.__editor.getState().current().params), p)
const hist = (page) => page.evaluate(() => window.__editor.getState().current().historyIndex)
const rect = async (page, sel) => { const r = await page.locator(sel).first().boundingBox(); return { x: r.x, y: r.y, w: r.width, h: r.height } }

async function fresh(page) {
  await page.goto(URL)
  await page.waitForFunction(() => window.__editor)
  await page.evaluate(() => { indexedDB.deleteDatabase('hyeonsangsil'); localStorage.clear() })
  await page.reload()
  await page.waitForSelector('.empty')
}

async function ready(page, timeout = 120000) {
  await page.waitForFunction(() => {
    const s = window.__editor.getState()
    return s.shownId !== null && s.shownId === s.currentId && s.current()?.status === 'ready' && s.current()?.stats
  }, null, { timeout })
  await page.evaluate((ids) => {
    const s = window.__editor.getState()
    s.setTab('adjust')
    for (const id of ids) s.setCollapsed(id, false)
  }, SECTIONS)
  await page.waitForTimeout(300)
}

async function openScene(page) {
  await fresh(page)
  const buf = fs.readFileSync(SCENE)
  await page.evaluate(async (b64) => {
    const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    await window.__editor.getState().openFiles([new File([bin], 'scene.jpg', { type: 'image/jpeg', lastModified: 1000 })])
  }, buf.toString('base64'))
  await ready(page)
}

const show = (page, i) => page.evaluate((i) => document.querySelectorAll('.adjust > .section')[i].scrollIntoView({ block: 'center' }), i)

async function desktop(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(String(e)))
  await openScene(page)

  // ── 곡선 ──
  await show(page, 2)
  await page.waitForTimeout(100)
  let r = await rect(page, '.curve-plot')
  const at = (x, y) => [r.x + r.w * x, r.y + r.h * (1 - y)]
  let h0 = await hist(page)
  await page.mouse.click(...at(0.5, 0.6))
  let c = await get(page, 'curve.rgb')
  check('곡선: 눌러 점 더하기', c.length === 3 && near(c[1][0], 0.5, 0.01) && near(c[1][1], 0.6, 0.01), JSON.stringify(c))
  check('곡선: 더하기 = 기록 한 칸', (await hist(page)) === h0 + 1)
  check('곡선: 새 점에 초점', await page.evaluate(() => document.activeElement?.dataset.point === '1'))
  await page.waitForTimeout(500)
  await page.mouse.move(...at(0.5, 0.6))
  await page.mouse.down()
  await page.mouse.move(...at(0.45, 0.65), { steps: 3 })
  await page.mouse.move(...at(0.4, 0.7), { steps: 3 })
  await page.mouse.up()
  c = await get(page, 'curve.rgb')
  check('곡선: 끌어 옮기기', near(c[1][0], 0.4, 0.01) && near(c[1][1], 0.7, 0.01), JSON.stringify(c[1]))
  check('곡선: 끌기 = 기록 한 칸', (await hist(page)) === h0 + 2)
  // 이웃 점 넘어가지 않기
  await page.mouse.move(...at(0.4, 0.7))
  await page.mouse.down()
  await page.mouse.move(...at(1.0, 0.7), { steps: 4 })
  await page.mouse.up()
  c = await get(page, 'curve.rgb')
  check('곡선: 이웃 점을 넘지 않음', c[1][0] <= c[2][0] - 0.0199 && c[1][0] > 0.9, JSON.stringify(c))
  await page.evaluate(() => window.__editor.getState().undo())
  // 키보드
  await page.focus('.curve-point[data-point="1"]')
  const before = (await get(page, 'curve.rgb'))[1]
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Shift+ArrowRight')
  c = await get(page, 'curve.rgb')
  check('곡선: 화살표 미세 이동', near(c[1][1] - before[1], 2 / 255, 0.003) && near(c[1][0] - before[0], 10 / 255, 0.003), `${JSON.stringify(before)} → ${JSON.stringify(c[1])}`)
  const hk = await hist(page)
  await page.waitForTimeout(500)
  check('곡선: 키보드 묶어 기록 한 칸', (await hist(page)) === hk + 1)
  await page.screenshot({ path: path.join(OUT, 'i-curve-point.png') })
  // 값 칸
  await page.fill('.curve-field >> nth=0 >> input', '100')
  await page.keyboard.press('Enter')
  await page.fill('.curve-field >> nth=1 >> input', '150')
  await page.keyboard.press('Enter')
  c = await get(page, 'curve.rgb')
  check('곡선: 입력 · 출력 숫자 칸', near(c[1][0], 100 / 255, 0.001) && near(c[1][1], 150 / 255, 0.001), JSON.stringify(c[1]))
  // 두 번 눌러 지우기
  await page.waitForTimeout(500)
  await page.mouse.dblclick(...at(c[1][0], c[1][1]))
  c = await get(page, 'curve.rgb')
  check('곡선: 두 번 눌러 지우기', c.length === 2, JSON.stringify(c))
  // 밖으로 끌어 지우기
  await page.waitForTimeout(500)
  await page.mouse.click(...at(0.3, 0.3))
  await page.waitForTimeout(500)
  await page.mouse.move(...at(0.3, 0.3))
  await page.mouse.down()
  await page.mouse.move(r.x + r.w * 0.3, r.y - 30, { steps: 4 })
  await page.mouse.move(r.x + r.w * 0.3, r.y - 60, { steps: 2 })
  const fading = await page.evaluate(() => !!document.querySelector('.curve-point[data-removing]'))
  await page.mouse.up()
  c = await get(page, 'curve.rgb')
  check('곡선: 밖으로 끌어 지우기', c.length === 2 && fading, `${JSON.stringify(c)} 흐려짐=${fading}`)
  // 더하기 · 지우기 단추
  await page.click('.curve-bar .icon-btn >> nth=0')
  c = await get(page, 'curve.rgb')
  check('곡선: 더하기 단추(곡선 위 가운데)', c.length === 3 && near(c[1][0], 0.5, 0.01) && near(c[1][1], 0.5, 0.01), JSON.stringify(c))
  await page.keyboard.press('Delete')
  check('곡선: Delete 로 지우기', (await get(page, 'curve.rgb')).length === 2)
  // 끝 점
  await page.focus('.curve-point[data-point="0"]')
  await page.keyboard.press('Shift+ArrowUp')
  c = await get(page, 'curve.rgb')
  check('곡선: 끝 점 올리기', near(c[0][1], 10 / 255, 0.002) && c[0][0] === 0, JSON.stringify(c[0]))
  await page.keyboard.press('Delete')
  c = await get(page, 'curve.rgb')
  check('곡선: 끝 점은 지우지 않고 제자리로', c.length === 2 && c[0][0] === 0 && c[0][1] === 0, JSON.stringify(c))
  // 채널 · 프리셋
  await page.click('.curve-tabs .tab[data-tab="b"]')
  await page.click('.adj-chips .btn >> nth=2')
  c = await get(page, 'curve.b')
  check('곡선: 채널 탭 + 프리셋(강한 S → 파랑)', c.length === 4 && c[1][1] === 0.17 && (await get(page, 'curve.rgb')).length === 2, JSON.stringify(c))
  check('곡선: 고른 프리셋 눌림 표시', (await page.getAttribute('.adj-chips .btn >> nth=2', 'aria-pressed')) === 'true')
  await page.waitForTimeout(200)
  await page.screenshot({ path: path.join(OUT, 'i-curve-blue.png') })
  await page.click('.adj-chips .btn >> nth=0')
  check('곡선: 선형으로', (await get(page, 'curve.b')).length === 2)
  await page.click('.curve-tabs .tab[data-tab="rgb"]')

  // ── 색 바퀴 ──
  await show(page, 5)
  await page.waitForTimeout(100)
  let w = await rect(page, '.wheels .wheel >> nth=0')
  const R = w.w / 2
  const cx = w.x + R
  const cy = w.y + R
  h0 = await hist(page)
  await page.mouse.click(cx + R * 0.3, cy - R * 0.3)
  let g = await get(page, 'grading.shadows')
  check('바퀴: 눌러 색 고르기(45도)', near(g.h, 45, 2) && near(g.s, 42, 3), JSON.stringify(g))
  check('바퀴: 기록 한 칸', (await hist(page)) === h0 + 1)
  await page.waitForTimeout(500)
  await page.mouse.move(cx + R * 0.3, cy - R * 0.3)
  await page.mouse.down()
  await page.mouse.move(cx - R * 0.2, cy, { steps: 4 })
  await page.mouse.move(cx - R * 0.5, cy, { steps: 4 })
  await page.mouse.up()
  g = await get(page, 'grading.shadows')
  check('바퀴: 끌기(왼쪽 = 180도, 채도 50)', near(g.h, 180, 2) && near(g.s, 50, 3), JSON.stringify(g))
  // 밖으로 끌면 채도 100 에서 멈춤
  await page.mouse.move(cx - R * 0.5, cy)
  await page.mouse.down()
  await page.mouse.move(cx, cy + R * 2.5, { steps: 5 })
  await page.mouse.up()
  g = await get(page, 'grading.shadows')
  check('바퀴: 밖으로 끌어도 채도 100', g.s === 100 && near(g.h, 270, 2), JSON.stringify(g))
  await page.screenshot({ path: path.join(OUT, 'i-wheel-drag.png') })
  await page.waitForTimeout(500)
  await page.mouse.dblclick(cx + 5, cy + 5)
  g = await get(page, 'grading.shadows')
  check('바퀴: 두 번 눌러 처음으로', g.s === 0 && g.h === 0, JSON.stringify(g))
  // 키보드
  await page.focus('.wheels .wheel >> nth=1')
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Shift+ArrowUp')
  g = await get(page, 'grading.midtones')
  check('바퀴: 화살표(오른쪽 5 · 위 5)', near(g.h, 45, 3) && near(g.s, 7, 1), JSON.stringify(g))
  await page.keyboard.press('Delete')
  g = await get(page, 'grading.midtones')
  check('바퀴: Delete 로 처음으로', g.s === 0)
  check('바퀴: 읽어 주는 값', (await page.getAttribute('.wheels .wheel >> nth=1', 'aria-valuetext')) === '색상 0도, 채도 0')
  // 하나씩 보기
  await page.click('#root .section:nth-child(6) .tab[data-tab="highlights"]')
  await page.waitForTimeout(100)
  check('바퀴: 하나씩 보기(큰 바퀴 + 슬라이더 3)', (await page.locator('.wheel[data-size="l"]').count()) === 1 && (await page.locator('.section:nth-child(6) .slider').count()) === 5)
  await page.focus('.section:nth-child(6) .slider >> nth=1 >> .slider-range')
  for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight')
  await page.focus('.section:nth-child(6) .slider >> nth=0 >> .slider-range')
  await page.keyboard.press('End')
  g = await get(page, 'grading.highlights')
  check('바퀴: 색상 · 채도 슬라이더', g.s === 30 && g.h === 360, JSON.stringify(g))
  await page.waitForTimeout(500)
  await page.screenshot({ path: path.join(OUT, 'i-wheel-solo.png') })
  await page.evaluate(() => window.__editor.getState().resetPaths(['grading']))

  // ── 색상별 · 흑백 ──
  await show(page, 4)
  await page.click('.section:nth-child(5) .tab[data-tab="hue"]')
  await page.focus('.section:nth-child(5) .slider >> nth=3 >> .slider-range')
  await page.keyboard.press('Shift+ArrowRight')
  check('색상별: 색상 탭 → 초록 +10', (await get(page, 'hsl.hue.3')) === 10 && (await get(page, 'hsl.sat.3')) === 0)
  await page.waitForTimeout(500)
  const hl = await page.evaluate(() => { const d = window.__editor.getState().current(); return d.history[d.historyIndex].label.ko })
  check('색상별: 기록 이름', hl === '색상 · 초록', hl)
  await show(page, 6)
  check('흑백: 꺼져 있으면 색상별 밝기 잠김', await page.locator('.section:nth-child(7) .slider-range >> nth=0').isDisabled())
  await page.click('.section:nth-child(7) .btn[data-block]')
  check('흑백: 켜기', (await get(page, 'mono.on')) === true && !(await page.locator('.section:nth-child(7) .slider-range >> nth=0').isDisabled()))
  await page.waitForTimeout(300)
  await page.screenshot({ path: path.join(OUT, 'i-mono.png') })
  await page.evaluate(() => window.__editor.getState().resetAll())

  // ── 자동 · 구역 ──
  await show(page, 0)
  await page.click('.section:nth-child(2) .adj-auto')
  const light = await get(page, 'light')
  check('빛: 자동', Object.values(light).some((v) => v !== 0), JSON.stringify(light))
  await page.click('.section:nth-child(1) .adj-auto')
  const wbAuto = await get(page, 'wb')
  const wbLabel = await page.evaluate(() => { const d = window.__editor.getState().current(); return d.history[d.historyIndex].label.ko })
  check('화이트밸런스: 자동', wbLabel === '화이트밸런스 자동' || (wbAuto.temp === 0 && wbAuto.tint === 0), `${JSON.stringify(wbAuto)} 기록 「${wbLabel}」`)
  check('JPEG: 켈빈 줄 없음', (await page.locator('.adj-wb-row').count()) === 0)
  check('JPEG: 기본 톤 고르기 없음', (await page.locator('.section:nth-child(2) .adj-row').count()) === 0)
  check('JPEG: 확대 안내 없음(62%)', (await page.locator('.adj-hint').count()) === 0)

  // ── 끄는 동안 다시 그리는 범위 ──
  const perf = await page.evaluate(async () => {
    const s = window.__editor.getState()
    const root = document.querySelector('.adjust')
    const touched = new Set()
    const mo = new MutationObserver((list) => { for (const m of list) touched.add(m.target.closest ? (m.target.closest('.slider')?.querySelector('.slider-label')?.textContent ?? m.target.getAttribute('class')) : 'text') })
    mo.observe(root, { subtree: true, childList: true, attributes: true, characterData: true })
    const t0 = performance.now()
    for (let i = 1; i <= 200; i++) { s.setValue('light.contrast', (i % 100) + 1); await Promise.resolve() }
    await new Promise((r) => setTimeout(r, 50))
    const ms = performance.now() - t0 - 50
    mo.disconnect()
    s.setValue('light.contrast', 0)
    return { ms, touched: [...touched], sliders: root.querySelectorAll('.slider').length }
  })
  check('끄는 동안: 바뀌는 DOM 은 그 슬라이더뿐', perf.touched.every((x) => x === '대비' || x === 'curve-hist' || x === 'curve-svg'), JSON.stringify(perf))

  check('콘솔 오류 없음(데스크톱)', errors.length === 0, errors.join(' | '))
  await ctx.close()
}

async function touch(browser) {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 740 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true })
  const page = await ctx.newPage()
  const errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(String(e)))
  await openScene(page)
  const cdp = await ctx.newCDPSession(page)
  const tp = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x, y, id: 1 })) })
  const swipe = async (from, to, steps = 6) => {
    await tp('touchStart', [from])
    for (let i = 1; i <= steps; i++) {
      await tp('touchMove', [[from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps]])
      await page.waitForTimeout(16)
    }
    await tp('touchEnd', [])
    await page.waitForTimeout(80)
  }

  await page.evaluate(() => document.querySelector('.curve-tabs').scrollIntoView({ block: 'start' }))
  await page.waitForTimeout(200)
  let r = await rect(page, '.curve-plot')
  const body = await rect(page, '.panel-body')
  check('375: 곡선 틀이 패널 안에 다 보임', r.y >= body.y && r.y + r.h <= body.y + body.h + 1, `틀 ${Math.round(r.y)}–${Math.round(r.y + r.h)} / 패널 ${Math.round(body.y)}–${Math.round(body.y + body.h)}`)
  const at = (x, y) => [r.x + r.w * x, r.y + r.h * (1 - y)]
  await page.touchscreen.tap(...at(0.5, 0.65))
  await page.waitForTimeout(150)
  let c = await get(page, 'curve.rgb')
  check('터치: 눌렀다 떼어 점 더하기', c.length === 3 && near(c[1][0], 0.5, 0.02) && near(c[1][1], 0.65, 0.02), JSON.stringify(c))
  await page.waitForTimeout(500)
  await swipe(at(0.5, 0.65), at(0.35, 0.4))
  c = await get(page, 'curve.rgb')
  check('터치: 점 끌기', c.length === 3 && near(c[1][0], 0.35, 0.03) && near(c[1][1], 0.4, 0.04), JSON.stringify(c))
  // 빈 곳을 위로 쓸면 점이 아니라 패널이 넘어간다
  const top0 = await page.evaluate(() => document.querySelector('.panel-body').scrollTop)
  await swipe(at(0.8, 0.3), [at(0.8, 0.3)[0], at(0.8, 0.3)[1] - 90], 8)
  await page.waitForTimeout(300)
  const top1 = await page.evaluate(() => document.querySelector('.panel-body').scrollTop)
  c = await get(page, 'curve.rgb')
  check('터치: 빈 곳을 쓸면 패널이 넘어가고 점은 그대로', top1 > top0 + 20 && c.length === 3, `scrollTop ${top0} → ${top1}, 점 ${c.length}`)
  await page.evaluate(() => document.querySelector('.curve-tabs').scrollIntoView({ block: 'start' }))
  await page.waitForTimeout(200)
  r = await rect(page, '.curve-plot')
  c = await get(page, 'curve.rgb')
  // 두 번 톡톡 = 지우기
  await page.waitForTimeout(500)
  await page.touchscreen.tap(...at(c[1][0], c[1][1]))
  await page.waitForTimeout(120)
  await page.touchscreen.tap(...at(c[1][0], c[1][1]))
  await page.waitForTimeout(150)
  c = await get(page, 'curve.rgb')
  check('터치: 두 번 눌러 지우기', c.length === 2, JSON.stringify(c))
  await page.screenshot({ path: path.join(OUT, 'i-375-curve.png') })

  // 바퀴: 터치는 누른 자리로 뛰지 않고 움직인 만큼
  await page.evaluate(() => document.querySelectorAll('.adjust > .section')[5].scrollIntoView({ block: 'start' }))
  await page.waitForTimeout(200)
  const w = await rect(page, '.wheels .wheel >> nth=0')
  const R = w.w / 2
  const cx = w.x + R
  const cy = w.y + R
  await page.touchscreen.tap(cx + R * 0.6, cy)
  await page.waitForTimeout(150)
  let g = await get(page, 'grading.shadows')
  check('터치 바퀴: 한 번 누르기만으로는 안 바뀜', g.s === 0, JSON.stringify(g))
  await page.waitForTimeout(500)
  await swipe([cx + R * 0.6, cy + R * 0.2], [cx + R * 0.6, cy + R * 0.2 - R * 0.4])
  g = await get(page, 'grading.shadows')
  check('터치 바퀴: 움직인 만큼(위로 0.4 → 90도, 채도 40)', near(g.h, 90, 3) && near(g.s, 40, 4), JSON.stringify(g))
  await page.screenshot({ path: path.join(OUT, 'i-375-wheel.png') })
  check('375: 가로 넘침 없음', await page.evaluate(() => { const b = document.querySelector('.panel-body'); return b.scrollWidth <= b.clientWidth + 1 }), await page.evaluate(() => { const b = document.querySelector('.panel-body'); return `${b.scrollWidth}/${b.clientWidth}` }))
  check('콘솔 오류 없음(375)', errors.length === 0, errors.join(' | '))
  await ctx.close()
}

async function raw(browser) {
  if (!fs.existsSync(NEF)) {
    console.log('skip NEF 없음')
    return
  }
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(String(e)))
  await fresh(page)
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.empty .btn').first().click()])
  await chooser.setFiles([NEF])
  await ready(page)
  const info = await page.evaluate(() => { const d = window.__editor.getState().current(); return { kind: d.kind, linear: d.linearSource, k: d.meta?.asShotKelvin, iso: d.meta?.iso, detail: d.params.detail, scale: window.__editor.getState().viewTransform().scale } })
  console.log('NEF', JSON.stringify(info))
  check('RAW: 켈빈 줄 보임', (await page.locator('.adj-wb-row').count()) === 1 && !!info.k, `촬영 ${info.k}K`)
  const kText = await page.inputValue('.adj-kelvin input')
  check('RAW: 켈빈 값 = 촬영 색온도', near(Number(kText), info.k, 10), `${kText}K`)
  check('RAW: 광원 = 촬영 그대로', (await page.textContent('.adj-wb-preset .btn-label')) === '촬영 그대로')
  await page.click('.adj-wb-preset')
  await page.waitForTimeout(200)
  await page.screenshot({ path: path.join(OUT, 'i-raw-wb-menu.png') })
  await page.click('.menu:popover-open .menu-item >> nth=4')
  await page.waitForTimeout(200)
  let wb = await get(page, 'wb')
  let k = Number(await page.inputValue('.adj-kelvin input'))
  check('RAW: 텅스텐 프리셋 → 2850K', near(k, 2850, 60) && wb.temp < 0 && wb.tint === 0, `temp ${wb.temp} → ${k}K, 이름 ${await page.textContent('.adj-wb-preset .btn-label')}`)
  await page.fill('.adj-kelvin input', '6500')
  await page.keyboard.press('Enter')
  wb = await get(page, 'wb')
  k = Number(await page.inputValue('.adj-kelvin input'))
  check('RAW: 켈빈 직접 입력 6500', near(k, 6500, 150), `temp ${wb.temp} → ${k}K, 이름 ${await page.textContent('.adj-wb-preset .btn-label')}`)
  await page.waitForTimeout(300)
  await page.screenshot({ path: path.join(OUT, 'i-raw-top.png') })
  // 기본 톤
  check('RAW: 기본 톤 고르기 보임', (await page.locator('.section:nth-child(2) .adj-row .tab').count()) === 3)
  await page.click('.section:nth-child(2) .adj-row .tab[data-tab="none"]')
  check('RAW: 기본 톤 없음', (await get(page, 'profile.base')) === 'none')
  await page.click('.section:nth-child(2) .adj-row .tab[data-tab="auto"]')
  // 세부: 처음 값 · 더블클릭
  await show(page, 8)
  await page.waitForTimeout(200)
  const base = info.detail
  check('RAW: 세부 처음 값이 0 이 아님', base.sharpen > 0, JSON.stringify(base))
  check('RAW: 처음 값이면 바뀜 표시 없음', !(await page.locator('.section:nth-child(9) .section-dot').count()) && !(await page.getAttribute('.section:nth-child(9) .slider >> nth=0', 'data-changed')))
  await page.focus('.section:nth-child(9) .slider >> nth=0 >> .slider-range')
  await page.keyboard.press('End')
  check('RAW: 선명 150', (await get(page, 'detail.sharpen')) === 150)
  await page.waitForTimeout(500)
  await page.dblclick('.section:nth-child(9) .slider >> nth=0 >> .slider-label')
  check('RAW: 더블클릭 = 문서 처음 값', (await get(page, 'detail.sharpen')) === base.sharpen, `${await get(page, 'detail.sharpen')} (처음 ${base.sharpen})`)
  // 확대 안내
  check('RAW: 맞춤(30% 미만)에서 안내 보임', (await page.locator('.adj-hint').count()) === 1, `확대율 ${info.scale.toFixed(3)}`)
  await page.waitForTimeout(300)
  await page.screenshot({ path: path.join(OUT, 'i-raw-detail.png') })
  await page.click('.adj-hint .btn')
  await page.waitForTimeout(400)
  const sc = await page.evaluate(() => window.__editor.getState().viewTransform().scale)
  check('RAW: 100% 로 보면 안내 사라짐', (await page.locator('.adj-hint').count()) === 0 && near(sc, 1, 0.01), `확대율 ${sc}`)
  check('콘솔 오류 없음(RAW)', errors.length === 0, errors.join(' | '))
  await ctx.close()
}

async function run() {
  fs.mkdirSync(OUT, { recursive: true })
  const browser = await chromium.launch()
  const warm = await browser.newPage()
  await warm.goto(URL)
  await warm.waitForFunction(() => window.__editor)
  await warm.waitForTimeout(2000)
  await warm.close()
  const only = process.argv[2]
  if (!only || only === 'desktop') await desktop(browser)
  if (!only || only === 'touch') await touch(browser)
  if (!only || only === 'raw') await raw(browser)
  await browser.close()
  const bad = results.filter((x) => !x.ok)
  console.log(`\n${results.length - bad.length}/${results.length} 통과`)
  if (bad.length) process.exitCode = 1
}

run().catch((e) => {
  console.error(e)
  process.exit(1)
})
