// 그 밖 확인(영어 화면 · Enter/취소 초점 · 자르기 도중 실행 취소 · 사진 바꾸기): node tests/tools/extra.cjs [1600|375]
const path = require('node:path')
const T = require('./lib.cjs')
const { check, f3 } = T
const width = Number(process.argv[2] || 1600)
const near = (a, b, tol) => Math.abs(a - b) <= tol

;(async () => {
  const { browser, page, errors, shot } = await T.start(width, 'scene')
  const ed = (fn, arg) => page.evaluate(fn, arg)
  try {
    const s0 = await T.snap(page)
    // ── Enter: 비율 단추에 초점이 있어도 적용
    await page.locator('#panel-tab-crop').click()
    await page.locator('.crop-ratios .choice', { hasText: /^1:1$/ }).click()
    await page.keyboard.press('Enter')
    await page.waitForTimeout(150)
    let s = await T.snap(page)
    check('비율 단추를 누른 뒤 Enter = 적용', s.tool === 'none' && s.geo.aspect === '1:1' && s.out.width === s.out.height, `${s.out.width}×${s.out.height}`)
    const applied = s.geo
    // ── 취소 단추에 초점 + Enter = 취소(적용 아님)
    await page.locator('#panel-tab-crop').click()
    await page.locator('.crop-tools .icon-btn').nth(1).click()
    await page.locator('.crop-actions .btn', { hasText: '취소' }).focus()
    await page.keyboard.press('Enter')
    await page.waitForTimeout(150)
    s = await T.snap(page)
    check('취소 단추에서 Enter = 취소', s.tool === 'none' && JSON.stringify(s.geo) === JSON.stringify(applied), `rotate90 ${s.geo.rotate90}`)
    // ── 직접 입력 칸에서 Esc 는 취소하지 않음
    await page.locator('#panel-tab-crop').click()
    await page.locator('.crop-custom .field').nth(0).focus()
    await page.keyboard.press('Escape')
    s = await T.snap(page)
    check('글 입력 중 Esc 는 도구를 끝내지 않음', s.tool === 'crop')
    await ed(() => document.activeElement && document.activeElement.blur())
    // ── 자르기 도중 실행 취소 → 그 뒤 Esc
    let box = await T.rect(page, '.crop-box')
    await T.drag(page, { x: box.r - 3, y: box.b - 3 }, { x: box.r - 3 - 40, y: box.b - 3 - 40 })
    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+z')
    s = await T.snap(page)
    const undone = s.tool === 'crop' && JSON.stringify(s.geo) !== JSON.stringify(applied)
    box = await T.rect(page, '.crop-box')
    await T.drag(page, { x: box.cx, y: box.cy }, { x: box.cx + 12, y: box.cy + 9 })
    await page.keyboard.press('Escape')
    await page.waitForTimeout(150)
    s = await T.snap(page)
    check('들어온 칸보다 앞으로 실행 취소한 뒤 Esc: 들어올 때 값으로', undone && s.tool === 'none' && JSON.stringify(s.geo) === JSON.stringify(applied), `${s.label} · ${JSON.stringify(s.geo.crop)}`)
    // ── 자르기 도중 다른 편집(처음으로 R) 뒤 Esc: 기하만 되돌림
    await ed(() => window.__ed().setValue('light.exposure', 0.7, { commit: true }))
    await page.locator('#panel-tab-crop').click()
    box = await T.rect(page, '.crop-box')
    await T.drag(page, { x: box.x + 3, y: box.y + 3 }, { x: box.x + 33, y: box.y + 33 })
    await ed(() => window.__ed().setValue('light.contrast', 20, { commit: true }))
    await page.keyboard.press('Escape')
    s = await T.snap(page)
    const p = await ed(() => window.__ed().current().params.light)
    check('도중에 다른 값이 바뀌었으면 기하만 되돌림', s.tool === 'none' && JSON.stringify(s.geo) === JSON.stringify(applied) && p.contrast === 20 && p.exposure === 0.7 && s.label === '자르기 취소', s.label)

    // ── 사진 두 장: 자르기 도구에서 사진을 바꿔도 틀이 그 사진 것
    await ed(() => window.__ed().resetAll())
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.topbar-open').first().click()])
    await chooser.setFiles([path.join(T.ASSETS, 'scene.png')])
    await T.waitReady(page, 60000, 'scene.png')
    await page.locator('#panel-tab-crop').click()
    box = await T.rect(page, '.crop-box')
    await T.drag(page, { x: box.r - 3, y: box.b - 3 }, { x: box.r - 3 - 80, y: box.b - 3 - 50 })
    const second = (await T.snap(page)).geo
    await ed(() => window.__ed().stepDoc(-1))
    await T.waitReady(page, 60000, 'scene.jpg')
    s = await T.snap(page)
    const b1 = await T.rect(page, '.crop-box')
    const full = await T.orientedToPage(page, [{ x: 0, y: 0 }, { x: 1, y: 1 }])
    check('사진을 바꾸면 그 사진의 틀', s.tool === 'crop' && s.geo.crop.w === 1 && near(b1.x, full[0].x, 1) && near(b1.r, full[1].x, 1), `틀 ${f3(b1.w)}`)
    await T.drag(page, { x: b1.x + 3, y: b1.y + 3 }, { x: b1.x + 43, y: b1.y + 23 })
    await page.keyboard.press('Escape')
    s = await T.snap(page)
    await ed(() => window.__ed().stepDoc(1))
    await T.waitReady(page, 60000, 'scene.png')
    const other = (await T.snap(page)).geo
    check('Esc 는 지금 사진만 되돌림', s.geo.crop.w === 1 && JSON.stringify(other) === JSON.stringify(second))

    // ── 영어 화면
    await ed(async () => {
      const m = await import('/src/ui/i18n.ts')
      m.setLang('en')
    })
    await page.locator('#panel-tab-crop').click()
    await page.waitForTimeout(200)
    const texts = await page.locator('.crop-panel').innerText()
    check('영어: 자르기 패널', /Result size/.test(texts) && /Free/.test(texts) && /Apply/.test(texts) && !/[가-힣]/.test(texts), texts.replace(/\s+/g, ' ').slice(0, 120))
    await shot('50-en-crop')
    await page.locator('#panel-tab-mask').click()
    await page.locator('.mask-add .btn').nth(1).click()
    await page.locator('.mask-add .icon-btn').click()
    await page.waitForTimeout(200)
    const mt = await page.locator('.mask-panel').innerText()
    const overflow = await ed(() => [...document.querySelectorAll('.mask-panel *, .crop-panel *')].filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow === 'visible').length)
    check('영어: 부분 패널', /Radial 1 adjustments/.test(mt) && /Feather/.test(mt) && !/[가-힣]/.test(mt) && overflow === 0, mt.replace(/\s+/g, ' ').slice(0, 120))
    await shot('51-en-mask')
    const labels = await page.locator('.mask-handle').evaluateAll((els) => els.map((x) => x.getAttribute('aria-label')))
    check('영어: 손잡이 이름', labels.length === 7 && labels.every((x) => x && !/[가-힣]/.test(x)), labels.join(' | '))
    void s0
  } catch (e) {
    check('끝까지 돎', false, String(e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : e))
  }
  check('콘솔 오류 없음', errors.length === 0, errors.slice(0, 3).join(' | '))
  await browser.close()
  const bad = T.results.filter((r) => !r.ok).length
  console.log(`\n${T.results.length - bad}/${T.results.length} 통과`)
  process.exit(bad ? 1 : 0)
})()
