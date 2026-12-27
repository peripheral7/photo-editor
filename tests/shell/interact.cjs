// 화면 뼈대 동작 확인(진짜 마우스 · 키보드 입력): 슬라이더 · 기록 · 확대/이동 · 단축키 · 설정 복사 · 저장본 잇기 · 언어.
//   PHOTO_VITE_CACHE=node_modules/.vite-shell npx vite --port 5193 &
//   node tests/shell/interact.cjs          (주소를 바꾸려면 SHELL_URL=…)
// 결과: 항목마다 ok / FAIL 한 줄, 실패가 있으면 종료 코드 1
const path = require('node:path')
const fs = require('node:fs')
const { chromium } = require('playwright')

const URL = process.env.SHELL_URL || 'http://localhost:5193/'
const OUT = path.join(__dirname, '..', 'out', 'shell')
const SCENE = path.join(__dirname, '..', 'assets', 'scene.jpg')

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}
const near = (a, b, eps) => Math.abs(a - b) <= eps

async function run() {
  fs.mkdirSync(OUT, { recursive: true })
  const tmp = path.join(OUT, 'tmp')
  fs.mkdirSync(tmp, { recursive: true })
  const fileA = path.join(tmp, 'first.jpg')
  const fileB = path.join(tmp, 'second.jpg')
  for (const f of [fileA, fileB]) if (!fs.existsSync(f)) fs.copyFileSync(SCENE, f)

  const browser = await chromium.launch()
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } })
  const page = await ctx.newPage()
  const errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(String(e)))

  const st = (fn, arg) => page.evaluate(fn, arg)
  const cur = () =>
    st(() => {
      const s = window.__editor.getState()
      const d = s.current()
      return d && { p: d.params, hi: d.historyIndex, hl: d.history.length, dirty: d.dirty, status: d.status, auto: d.auto, name: d.name, label: d.history[d.historyIndex].label.ko, disabled: d.disabled }
    })
  const ui = () =>
    st(() => {
      const s = window.__editor.getState()
      return { tab: s.tab, tool: s.tool, flags: s.flags, view: s.view, vt: s.viewTransform(), out: s.outSize(), box: s.box, docs: s.docs.length, currentId: s.currentId, selection: s.selection.length, toasts: s.toasts.map((x) => x.text), presets: s.presets.length }
    })
  const ready = () =>
    page.waitForFunction(() => {
      const s = window.__editor.getState()
      return s.shownId !== null && s.shownId === s.currentId && s.current()?.status === 'ready' && s.current()?.stats
    })
  const openBoth = async () => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('.empty .btn')])
    await chooser.setFiles([fileA, fileB])
    await ready()
  }

  // 개발 서버가 처음 묶음을 만들며 새로 고칠 수 있어 한 번 데운다
  await page.goto(URL)
  await page.waitForFunction(() => window.__editor)
  await page.waitForTimeout(2500)
  await page.goto(URL)
  await page.waitForFunction(() => window.__editor)
  await st(async () => {
    indexedDB.deleteDatabase('hyeonsangsil')
    localStorage.clear()
  })
  await page.reload()
  await page.waitForSelector('.empty')

  // ── 열기
  await openBoth()
  let u = await ui()
  let d = await cur()
  check('여러 장 열기 → 문서 2개, 첫 장이 뜸', u.docs === 2 && d.name === 'first.jpg' && d.status === 'ready')
  check('처음 열면 자동 탭', u.tab === 'auto')
  await page.waitForFunction(() => document.querySelectorAll('.strip-frame img').length === 2, null, { timeout: 5000 }).catch(() => {})
  check('필름스트립 그림 2장', (await page.locator('.strip-frame img').count()) === 2, `${await page.locator('.strip-frame img').count()}장`)

  // ── 슬라이더
  await page.keyboard.press('d')
  u = await ui()
  check('D → 조정 탭', u.tab === 'adjust')
  const range = page.locator('.slider', { hasText: '노출' }).locator('input[type=range]')
  const box = await range.boundingBox()
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  await page.mouse.move(cx, cy)
  await page.mouse.down()
  await page.mouse.move(cx + 20, cy, { steps: 4 })
  const mid = await cur()
  await page.mouse.move(cx + 40, cy, { steps: 4 })
  await page.mouse.up()
  await page.waitForTimeout(80)
  d = await cur()
  check('끄는 중에는 값만 바뀌고 기록 없음', mid.p.light.exposure > 0 && mid.hi === 0 && mid.dirty, `중간 ${mid.p.light.exposure}`)
  check('놓으면 기록 한 칸', d.hi === 1 && !d.dirty && d.p.light.exposure > mid.p.light.exposure, `노출 ${d.p.light.exposure}, 기록 ${d.hi}, 이름 ${d.label}`)

  const valueBox = page.locator('.slider', { hasText: '노출' }).locator('.slider-value')
  await valueBox.click()
  await valueBox.fill('1.25')
  await valueBox.press('Enter')
  d = await cur()
  check('값 칸에 숫자 입력', d.p.light.exposure === 1.25 && d.hi === 2, `노출 ${d.p.light.exposure}`)
  await valueBox.fill('99')
  await valueBox.press('Enter')
  d = await cur()
  check('범위 밖 입력은 끝값으로', d.p.light.exposure === 5, `노출 ${d.p.light.exposure}`)

  await range.focus()
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Shift+ArrowLeft')
  await page.waitForTimeout(600)
  d = await cur()
  check('키보드 걸음(←3 + Shift←) · 한 칸으로 묶어 기록', near(d.p.light.exposure, 5 - 0.03 - 0.1, 1e-6) && d.hi === 4, `노출 ${d.p.light.exposure}, 기록 ${d.hi}`)

  await range.dblclick()
  await page.waitForTimeout(80)
  d = await cur()
  check('더블클릭 = 처음 값', d.p.light.exposure === 0, `노출 ${d.p.light.exposure}`)
  const hiAfterReset = d.hi

  // ── 실행 취소 · 다시
  await page.locator('.viewport').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('Control+z')
  d = await cur()
  check('Ctrl+Z', d.hi === hiAfterReset - 1 && d.p.light.exposure !== 0, `노출 ${d.p.light.exposure}`)
  await page.keyboard.press('Control+Shift+z')
  d = await cur()
  check('Ctrl+Shift+Z', d.hi === hiAfterReset && d.p.light.exposure === 0)
  await page.click('[aria-label="실행 취소"]')
  d = await cur()
  check('위 띠 실행 취소 단추', d.hi === hiAfterReset - 1)

  // ── 구역 눈 · 처음으로
  await st(() => window.__editor.getState().setValue('light.contrast', 40, { commit: true }))
  const lightSection = page.locator('.section', { hasText: '밝기' }).first()
  await lightSection.locator('[aria-label="밝기 끄기"]').click()
  const eff = await st(() => {
    const s = window.__editor.getState()
    return { raw: s.current().params.light.contrast, render: s.renderParams().light.contrast, enabled: s.isEnabled(['light']) }
  })
  check('구역 끄기: 값은 남고 그릴 때만 기본값', eff.raw === 40 && eff.render === 0 && !eff.enabled)
  await lightSection.locator('[aria-label="밝기 켜기"]').click()
  check('구역 바뀜 점', (await lightSection.locator('.section-dot').count()) === 1)
  await lightSection.locator('[aria-label="밝기 처음으로"]').click()
  d = await cur()
  check('구역 처음으로', d.p.light.contrast === 0 && d.p.light.exposure === 0 && (await lightSection.locator('.section-dot').count()) === 0)

  // ── 확대 · 이동
  const vp = await page.locator('.viewport').boundingBox()
  const ax = 300
  const ay = 200
  const uvAt = (v, x, y) => ({ x: v.vt.cx + (x * v.box.dpr - v.vt.width / 2) / (v.out.width * v.vt.scale), y: v.vt.cy + (y * v.box.dpr - v.vt.height / 2) / (v.out.height * v.vt.scale) })
  const before = await ui()
  const uv0 = uvAt(before, ax, ay)
  await page.mouse.move(vp.x + ax, vp.y + ay)
  await page.mouse.wheel(0, -400)
  await page.waitForTimeout(80)
  let after = await ui()
  const uv1 = uvAt(after, ax, ay)
  check('휠 확대(커서 아래 점 고정)', !after.view.fit && after.vt.scale > before.vt.scale && near(uv0.x, uv1.x, 2e-3) && near(uv0.y, uv1.y, 2e-3), `${before.vt.scale.toFixed(3)} → ${after.vt.scale.toFixed(3)}, 점 어긋남 ${(Math.abs(uv0.x - uv1.x) * after.out.width).toFixed(2)}px`)
  await page.keyboard.press('1')
  after = await ui()
  check('1 → 100%', near(after.vt.scale, 1, 1e-6))
  const c0 = after.vt.cx
  await page.mouse.move(vp.x + 400, vp.y + 300)
  await page.mouse.down()
  await page.mouse.move(vp.x + 300, vp.y + 260, { steps: 5 })
  await page.mouse.up()
  after = await ui()
  check('끌어 이동', near(after.vt.cx - c0, 100 / after.out.width, 2e-3), `cx ${c0.toFixed(4)} → ${after.vt.cx.toFixed(4)}`)
  check('끌기는 길게 누르기로 치지 않음', after.flags.before === false)
  await page.mouse.dblclick(vp.x + 300, vp.y + 260)
  after = await ui()
  check('더블클릭 → 맞춤', after.view.fit)
  await page.mouse.dblclick(vp.x + 300, vp.y + 260)
  after = await ui()
  check('더블클릭 → 100%', !after.view.fit && near(after.vt.scale, 1, 1e-6))
  await page.keyboard.press('0')
  check('0 → 맞춤', (await ui()).view.fit)
  await page.keyboard.press('+')
  check('+ → 확대', !(await ui()).view.fit)
  await page.keyboard.press('0')

  // ── 원본 보기
  await page.keyboard.down('\\')
  const held = (await ui()).flags.before
  await page.keyboard.up('\\')
  check('\\ 누르는 동안 원본', held && !(await ui()).flags.before)
  await page.mouse.move(vp.x + 300, vp.y + 300)
  await page.mouse.down()
  await page.waitForTimeout(600)
  const pressed = (await ui()).flags.before
  await page.mouse.up()
  check('길게 누르면 원본', pressed && !(await ui()).flags.before)

  // ── 도구 · 탭 단축키
  await page.keyboard.press('c')
  u = await ui()
  const cropOut = u.out
  check('C → 자르기 도구 + 탭', u.tool === 'crop' && u.tab === 'crop' && (await page.locator('.crop-frame').count()) === 1)
  await page.keyboard.press('Escape')
  u = await ui()
  check('Esc → 도구 끝, 앞 탭으로', u.tool === 'none' && u.tab === 'adjust', `탭 ${u.tab}`)
  await page.keyboard.press('m')
  check('M → 부분 탭 + 도구', (await ui()).tool === 'mask' && (await ui()).tab === 'mask')
  await page.keyboard.press('f')
  check('F → 필터 탭(도구 꺼짐)', (await ui()).tab === 'looks' && (await ui()).tool === 'none')
  await page.keyboard.press('y')
  check('Y → 나눠 보기', (await ui()).flags.split === 0.5 && (await page.locator('.viewport-split').count()) === 1)
  const sp = await page.locator('.viewport-split').boundingBox()
  await page.mouse.move(sp.x + sp.width / 2, sp.y + 100)
  await page.mouse.down()
  await page.mouse.move(vp.x + vp.width * 0.25, sp.y + 100, { steps: 4 })
  await page.mouse.up()
  u = await ui()
  check('나눠 보기 경계 끌기', near(u.flags.split, 0.25, 0.01) && u.view.fit, `split ${u.flags.split}`)
  await page.keyboard.press('y')
  await page.keyboard.press('j')
  check('J → 넘침 경고', (await ui()).flags.clipWarn)
  await page.keyboard.press('j')

  // ── 자동 · 필터(임시 패널)
  await page.keyboard.press('a')
  const base = (await cur()).p
  await page.locator('.choice').first().click()
  d = await cur()
  check('자동 컨셉 누르기 → 값 바뀜 + 기록', d.auto.concept !== null && JSON.stringify(d.p) !== JSON.stringify(base), `컨셉 ${d.auto.concept}`)
  const at100 = d.p
  await st(() => window.__editor.getState().applyAuto(window.__editor.getState().current().auto.concept, 50))
  d = await cur()
  check('자동 세기 50 → 다른 값', JSON.stringify(d.p) !== JSON.stringify(at100) && d.auto.strength === 50)
  await st(() => window.__editor.getState().applyAuto(null))
  d = await cur()
  check('자동 끄기 → 걸기 전 값', JSON.stringify(d.p) === JSON.stringify(base))
  await page.keyboard.press('f')
  await page.locator('.choice').nth(2).click()
  d = await cur()
  check('필터 누르기', d.p.look.id !== null, `필터 ${d.p.look.id}`)
  const resolvedOk = await st(() => {
    const r = window.__editor.getState().resolved()
    return typeof r.base === 'string' && Array.isArray(r.curves)
  })
  check('resolved() = 엔진에 줄 값', resolvedOk)

  // ── 설정 복사 → 다음 사진에 붙여넣기 → 맞추기
  await st(() => window.__editor.getState().setValue('light.exposure', 0.7, { commit: true }))
  await st(() => window.__editor.getState().setValue('geometry.straighten', 3, { commit: true }))
  await page.locator('.viewport').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('Control+c')
  check('Ctrl+C → 설정 복사 알림', (await ui()).toasts.some((x) => x.includes('복사')))
  await page.keyboard.press('ArrowRight')
  await ready()
  d = await cur()
  check('→ 다음 사진', d.name === 'second.jpg' && d.p.light.exposure === 0)
  await page.evaluate(() => window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: new DataTransfer(), cancelable: true })))
  d = await cur()
  check('붙여넣기: 보정은 넣고 기하는 그대로', d.p.light.exposure === 0.7 && d.p.look.id !== null && d.p.geometry.straighten === 0, `노출 ${d.p.light.exposure}, 기울임 ${d.p.geometry.straighten}`)
  await page.keyboard.press('r')
  d = await cur()
  check('R → 처음으로 + 되돌리기 알림', d.p.light.exposure === 0 && d.p.look.id === null && (await page.locator('.toast-action').count()) >= 1)
  await page.keyboard.press('ArrowLeft')
  await ready()
  await page.locator('.strip-frame').nth(1).locator('.strip-pick').click({ modifiers: ['Control'] })
  check('Ctrl+누르기 → 같이 고르기', (await ui()).selection === 1 && (await page.locator('.strip-sync').count()) === 1)
  await page.locator('.strip-sync .btn').first().click()
  const second = await st(() => window.__editor.getState().docs[1].params.light.exposure)
  check('고른 사진에 지금 설정 넣기', second === 0.7 && (await ui()).selection === 0)

  // ── 프리셋
  await st(() => window.__editor.getState().openDialog('presets'))
  await page.fill('.preset-new .field', '맑은 날')
  await page.keyboard.press('Enter')
  check('프리셋 저장', (await ui()).presets === 1)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(100)
  check('Esc 로 대화창 닫힘', (await st(() => window.__editor.getState().dialog)) === null)

  // ── 풍선 글
  await page.hover('[aria-label="설정 복사"]')
  await page.waitForTimeout(700)
  const tip = await page.evaluate(() => {
    const el = document.querySelector('.tooltip')
    return el && el.hasAttribute('data-show') ? el.textContent : null
  })
  check('풍선 글', tip !== null && tip.includes('설정 복사'), String(tip))
  await page.mouse.move(vp.x + 50, vp.y + 50)

  // ── 저장본 잇기
  await page.waitForTimeout(900)
  const saved = (await cur()).p
  await page.reload()
  await page.waitForSelector('.empty')
  await openBoth()
  d = await cur()
  check('다시 열면 편집값이 이어짐', JSON.stringify(d.p) === JSON.stringify(saved) && d.hi === 1 && d.label === '이어서 편집', `기록 ${d.hl}칸, ${d.label}`)
  check('프리셋도 남음', (await ui()).presets === 1)
  await page.keyboard.press('Control+z')
  d = await cur()
  check('이어 연 뒤 Ctrl+Z → 원본', d.p.light.exposure === 0 && d.p.look.id === null)

  // ── 언어
  await page.click('[aria-label="English 로 바꾸기"]')
  const en = await page.evaluate(() => ({ open: document.querySelector('.topbar-open .btn-label')?.textContent, tab: document.querySelector('.tab[aria-selected=true] .tab-label')?.textContent, lang: document.documentElement.lang }))
  check('영어로 바꾸기', en.open === 'Open' && en.lang === 'en', JSON.stringify(en))
  await page.screenshot({ path: path.join(OUT, 'interact-en.png') })
  await page.click('[aria-label="한국어로 바꾸기"]')

  // ── 닫기
  await page.locator('.strip-frame').first().locator('.strip-close').click()
  await ready()
  u = await ui()
  check('사진 닫기 → 옆 사진으로', u.docs === 1 && (await cur()).name === 'second.jpg')
  await page.locator('.strip-frame').first().locator('.strip-close').click()
  await page.waitForSelector('.empty')
  check('다 닫으면 빈 화면', (await ui()).docs === 0)

  // ── 미리보기 먼저 · 실패 안내(가짜 디코더로 돌릴 때만: SHELL_FAKE=1)
  if (process.env.SHELL_FAKE) {
    const fileRaw = path.join(tmp, 'shot.nef')
    const fileBad = path.join(tmp, 'bad.jpg')
    for (const f of [fileRaw, fileBad]) if (!fs.existsSync(f)) fs.copyFileSync(SCENE, f)
    await page.goto(`${URL}?slow=120`)
    await page.waitForSelector('.empty')
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('.empty .btn')])
    await chooser.setFiles([fileRaw, fileBad])
    await page.waitForFunction(() => window.__editor.getState().current()?.status === 'preview')
    await page.waitForTimeout(250)
    const chip = await page.locator('.viewport-chip-top').textContent()
    await page.screenshot({ path: path.join(OUT, 'interact-preview.png') })
    check('RAW: 미리보기가 먼저 뜨고 진행 표시', /푸는 중/.test(chip ?? ''), String(chip))
    await ready()
    d = await cur()
    check('RAW: 전체가 풀리면 준비됨', d.status === 'ready' && (await page.locator('.viewport-chip-top').count()) === 0)
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(() => window.__editor.getState().current()?.status === 'error')
    await page.waitForTimeout(200)
    await page.screenshot({ path: path.join(OUT, 'interact-error.png') })
    check('실패: 까닭과 다음 할 일', (await page.locator('.viewport-note').textContent()).includes('열지 못했어요') && (await page.locator('.viewport-note .btn').count()) === 2)
    errors.length = 0
    await page.locator('.viewport-note .btn').nth(1).click()
    await ready()
    check('실패한 사진 목록에서 빼기', (await ui()).docs === 1 && (await cur()).name === 'shot.nef')
  }

  check('콘솔 오류 없음', errors.length === 0, errors.slice(0, 3).join(' | '))
  void cropOut
  await browser.close()
  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length}/${results.length} 통과`)
  if (failed.length > 0) process.exitCode = 1
}

run().catch((e) => {
  console.error(e)
  process.exit(1)
})
