// 자르기 확인: node tests/tools/crop.cjs [1600|1200|375] [scene|nef]
const T = require('./lib.cjs')
const { check, f3 } = T
const width = Number(process.argv[2] || 1600)
const fileKey = process.argv[3] || 'scene'
const near = (a, b, tol) => Math.abs(a - b) <= tol

;(async () => {
  const { browser, page, errors, shot } = await T.start(width, fileKey)
  const ed = (fn, arg) => page.evaluate(fn, arg)
  try {
    const s0 = await T.snap(page)
    console.log('원본', s0.src, '배율', f3(s0.scale))
    // ── 들어가기
    await page.locator('#panel-tab-crop').click()
    await page.waitForTimeout(200)
    let s = await T.snap(page)
    let box = await T.rect(page, '.crop-box')
    const full = box
    check('탭을 열면 도구 crop + 틀', s.tool === 'crop' && !!box, `틀 ${f3(box.w)}×${f3(box.h)}`)
    const corners = await T.orientedToPage(page, [{ x: 0, y: 0 }, { x: 1, y: 1 }])
    check('틀이 그림 전체 위', near(box.x, corners[0].x, 1) && near(box.y, corners[0].y, 1) && near(box.r, corners[1].x, 1) && near(box.b, corners[1].y, 1), `틀 ${f3(box.x)},${f3(box.y)} 그림 ${f3(corners[0].x)},${f3(corners[0].y)}`)
    await shot('01-crop-open')

    // ── 귀 손잡이
    const dx = Math.round(full.w * 0.25)
    const dy = Math.round(full.h * 0.2)
    const mid = await T.drag(page, { x: full.r - 3, y: full.b - 3 }, { x: full.r - 3 - dx, y: full.b - 3 - dy }, { hold: () => T.snap(page) })
    s = await T.snap(page)
    box = await T.rect(page, '.crop-box')
    check('끄는 동안은 기록 안 함, 놓으면 한 칸', mid.dirty && mid.hl === s0.hl && s.hl === s0.hl + 1 && !s.dirty, `끄는 중 ${mid.hl} → ${s.hl} (${s.label})`)
    check('오른쪽 아래 귀를 끈 만큼 줄어듦', near(box.r, full.r - dx, 1.5) && near(box.b, full.b - dy, 1.5) && near(box.x, full.x, 1) && near(box.y, full.y, 1), `${f3(full.r - box.r)} / ${dx}, ${f3(full.b - box.b)} / ${dy}`)
    check('결과 크기 숫자', (await page.locator('.crop-size-value').innerText()) === `${s.out.width} × ${s.out.height}`, await page.locator('.crop-size-value').innerText())
    // ── 변 손잡이
    await T.drag(page, { x: box.x + 2, y: box.cy }, { x: box.x + 2 + 60, y: box.cy + 30 })
    let b2 = await T.rect(page, '.crop-box')
    check('왼쪽 변: 가로만 바뀜', near(b2.x, box.x + 60, 1.5) && near(b2.y, box.y, 0.6) && near(b2.b, box.b, 0.6) && near(b2.r, box.r, 0.6), `x ${f3(box.x)} → ${f3(b2.x)}`)
    // ── 안쪽 끌어 이동 + 가장자리에서 멈춤
    box = b2
    await T.drag(page, { x: box.cx, y: box.cy }, { x: box.cx + 30, y: box.cy + 20 })
    b2 = await T.rect(page, '.crop-box')
    check('안쪽을 끌면 이동', near(b2.x, box.x + 30, 1.5) && near(b2.y, box.y + 20, 1.5) && near(b2.w, box.w, 0.6) && near(b2.h, box.h, 0.6), `${f3(b2.x - box.x)}, ${f3(b2.y - box.y)}`)
    await T.drag(page, { x: b2.cx, y: b2.cy }, { x: b2.cx + 3000, y: b2.cy + 3000 })
    b2 = await T.rect(page, '.crop-box')
    s = await T.snap(page)
    check('그림 밖으로 안 나감(이동)', s.inside && near(b2.r, full.r, 1) && near(b2.b, full.b, 1) && near(b2.w, box.w, 0.6), `오른쪽 ${f3(b2.r)} / ${f3(full.r)}`)
    await T.drag(page, { x: b2.x + 2, y: b2.y + 2 }, { x: -500, y: -500 })
    s = await T.snap(page)
    check('그림 밖으로 안 나감(크기)', s.inside && s.geo.crop.x === 0 && s.geo.crop.y === 0 && near(s.geo.crop.w, 1, 1e-6) && near(s.geo.crop.h, 1, 1e-6), JSON.stringify(s.geo.crop))
    await shot('02-crop-dragged')

    // ── 비율
    const chips = await page.locator('.crop-ratios .choice').allInnerTexts()
    check('비율 단추 11개', chips.length === 11, chips.join(' '))
    const W = s.o.width
    const H = s.o.height
    for (const r of ['1:1', '4:5', '5:4', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16']) {
      await page.locator('.crop-ratios .choice', { hasText: new RegExp(`^${r}$`) }).click()
      s = await T.snap(page)
      const [a, b] = r.split(':').map(Number)
      const got = (s.geo.crop.w * W) / (s.geo.crop.h * H)
      const max = await ed(([W, H, ratio]) => window.__geo.maxCrop(W, H, 0, ratio), [W, H, a / b])
      const biggest = near(s.geo.crop.w, Math.min(1, max.w), 2e-4) && near(s.geo.crop.h, Math.min(1, max.h), 2e-4)
      check(`비율 ${r}`, near(got, a / b, 1e-6) && s.inside && s.geo.aspect === r && biggest, `${s.out.width}×${s.out.height} 비 ${f3(got)}${biggest ? ' 가장 큼' : ' 가장 크지 않음'}`)
      // 전체 틀에서 다음 비율을 본다
      await page.locator('.crop-ratios .choice', { hasText: /^자유$/ }).click()
      await ed(() => window.__ed().setValue('geometry.crop', { x: 0, y: 0, w: 1, h: 1 }, { commit: true }))
    }
    // 비율 고정 끌기
    await page.locator('.crop-ratios .choice', { hasText: /^16:9$/ }).click()
    box = await T.rect(page, '.crop-box')
    await T.drag(page, { x: box.x + 2, y: box.y + 2 }, { x: box.x + 2 + 120, y: box.y + 2 + 10 })
    s = await T.snap(page)
    b2 = await T.rect(page, '.crop-box')
    const diag = ((((box.w - 120) * 16) / 9 + (box.h - 10)) / ((16 / 9) ** 2 + 1)) * (16 / 9)
    check('비율 고정 귀 끌기: 16:9 유지 + 맞은편 귀 고정', near((s.geo.crop.w * W) / (s.geo.crop.h * H), 16 / 9, 1e-6) && near(b2.r, box.r, 0.6) && near(b2.b, box.b, 0.6) && near(b2.w, diag, 1.5), `${s.out.width}×${s.out.height} 너비 ${f3(box.w)} → ${f3(b2.w)} (대각선에 내린 값 ${f3(diag)})`)
    await T.drag(page, { x: b2.cx, y: b2.b - 2 }, { x: b2.cx, y: b2.b - 2 - 40 })
    s = await T.snap(page)
    check('비율 고정 변 끌기: 16:9 유지', near((s.geo.crop.w * W) / (s.geo.crop.h * H), 16 / 9, 1e-6) && s.inside, `${s.out.width}×${s.out.height}`)
    await shot('03-crop-16x9')
    // 가로↔세로
    await page.locator('.crop-custom .icon-btn').click()
    s = await T.snap(page)
    check('가로↔세로: 9:16', s.geo.aspect === '9:16' && near((s.geo.crop.w * W) / (s.geo.crop.h * H), 9 / 16, 1e-6) && s.inside, `${s.out.width}×${s.out.height}`)
    // 직접 입력
    const fields = page.locator('.crop-custom .field')
    await fields.nth(0).fill('2.35')
    await fields.nth(1).fill('1')
    await fields.nth(1).press('Enter')
    s = await T.snap(page)
    check('직접 입력 2.35:1', s.geo.aspect === '2.35:1' && near((s.geo.crop.w * W) / (s.geo.crop.h * H), 2.35, 1e-6) && s.tool === 'crop', `${s.out.width}×${s.out.height}`)
    await page.locator('.crop-custom .icon-btn').click()
    s = await T.snap(page)
    check('직접 입력 뒤 가로↔세로', s.geo.aspect === '1:2.35' && (await fields.nth(0).inputValue()) === '1' && (await fields.nth(1).inputValue()) === '2.35', s.geo.aspect)
    await page.locator('.crop-ratios .choice', { hasText: /^원본$/ }).click()
    s = await T.snap(page)
    check('원본 비율', s.geo.aspect === 'original' && near((s.geo.crop.w * W) / (s.geo.crop.h * H), W / H, 1e-6), `${s.out.width}×${s.out.height}`)
    await shot('04-crop-original')

    // ── 처음으로
    await page.locator('.crop-actions .btn', { hasText: '처음으로' }).click()
    s = await T.snap(page)
    check('처음으로', s.geo.aspect === null && s.geo.crop.w === 1 && s.geo.straighten === 0 && s.tool === 'crop', JSON.stringify(s.geo))

    // ── 기울임 슬라이더
    const range = page.locator('.crop-panel .slider-range').first()
    await range.focus()
    for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowRight')
    await page.waitForTimeout(500)
    s = await T.snap(page)
    const maxed = await ed(([W, H, deg]) => window.__geo.maxCrop(W, H, deg, null), [W, H, s.geo.straighten])
    check('기울임 +5.0° → 틀이 그림 안', near(s.geo.straighten, 5, 1e-9) && s.inside && near(s.geo.crop.w, maxed.w, 3e-4), `틀 ${f3(s.geo.crop.w)}×${f3(s.geo.crop.h)} (가장 큰 원본 비율 ${f3(maxed.w)})`)
    await shot('05-crop-tilt5')
    for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowLeft')
    await page.waitForTimeout(500)
    s = await T.snap(page)
    check('기울임을 되돌리면 틀도 돌아옴', s.geo.straighten === 0 && near(s.geo.crop.w, 1, 1e-6) && near(s.geo.crop.h, 1, 1e-6), JSON.stringify(s.geo.crop))

    // ── 틀 밖을 끌어 돌리기
    const vp = await T.rect(page, '.viewport')
    box = await T.rect(page, '.crop-box')
    const c = { x: vp.cx, y: vp.cy }
    // 틀 위쪽 빈 곳에서 시작
    const R = Math.min(vp.w, vp.h) / 2 - 10
    const a0 = -Math.PI / 2
    const at = (deg) => ({ x: c.x + R * Math.cos(a0 + (deg * Math.PI) / 180), y: c.y + R * Math.sin(a0 + (deg * Math.PI) / 180) })
    const start = at(0)
    const zone = await ed(([x, y]) => document.elementFromPoint(x, y)?.className, [start.x, start.y])
    const chip = await T.drag(page, start, at(12), { steps: 12, hold: () => page.locator('.crop-chip').innerText() })
    s = await T.snap(page)
    check('틀 밖을 끌면 기울어짐(시계 방향 = +)', zone === 'crop' && near(s.geo.straighten, 12, 0.35) && s.inside && s.label === '기울임', `잡은 곳 ${zone} → ${s.geo.straighten}° 끄는 중 표시 ${chip}`)
    await shot('06-crop-rotated')
    await T.drag(page, at(12), at(80), { steps: 20 })
    s = await T.snap(page)
    check('기울임 한계 45°', s.geo.straighten === 45 && s.inside, `${s.geo.straighten}`)
    await T.drag(page, at(80), at(80 - 52.5), { steps: 20 })
    s = await T.snap(page)
    check('반대로 끌어 −7.5°', near(s.geo.straighten, -7.5, 0.35) && s.inside, `${s.geo.straighten}`)

    // ── 기울인 채 손잡이 끌기: 그림 밖으로 못 나감
    box = await T.rect(page, '.crop-box')
    await T.drag(page, { x: box.r - 2, y: box.b - 2 }, { x: box.r + 400, y: box.b + 400 })
    s = await T.snap(page)
    const afterGrow = s.geo.crop
    check('기울인 채 키우기: 그림 안에서 멈춤', s.inside, JSON.stringify(afterGrow))
    box = await T.rect(page, '.crop-box')
    await T.drag(page, { x: box.x + 2, y: box.y + 2 }, { x: box.x + 90, y: box.y + 70 })
    await T.drag(page, { x: box.cx + 40, y: box.cy + 30 }, { x: box.cx - 900, y: box.cy - 40 })
    s = await T.snap(page)
    check('기울인 채 옮기기: 그림 안에서 미끄러짐', s.inside, JSON.stringify(s.geo.crop))
    await shot('07-crop-tilted-moved')

    // ── 확대 · 이동 상태에서도 손잡이가 포인터를 따라옴
    await ed(() => window.__ed().setValue('geometry.crop', { x: 0.35, y: 0.35, w: 0.3, h: 0.3 }, { commit: true }))
    await page.mouse.move(vp.cx, vp.cy)
    await page.mouse.wheel(0, -400)
    await page.waitForTimeout(80)
    await page.mouse.wheel(0, -500)
    await page.waitForTimeout(150)
    s = await T.snap(page)
    const zoomScale = s.scale
    box = await T.rect(page, '.crop-box')
    // Space + 끌기 = 이동
    await page.keyboard.down('Space')
    await T.drag(page, { x: vp.cx, y: vp.cy }, { x: vp.cx + 40, y: vp.cy + 25 })
    await page.keyboard.up('Space')
    b2 = await T.rect(page, '.crop-box')
    const s2 = await T.snap(page)
    check('확대 뒤 Space + 끌기 = 보기 이동(틀 값은 그대로)', !s.view.fit && near(b2.x - box.x, 40, 1.5) && near(b2.y - box.y, 25, 1.5) && JSON.stringify(s2.geo) === JSON.stringify(s.geo), `배율 ${f3(s0.scale)} → ${f3(zoomScale)}, 틀 ${f3(b2.x - box.x)}, ${f3(b2.y - box.y)}`)
    // 가운데 단추 끌기 = 이동
    await page.mouse.move(vp.cx, vp.cy)
    await page.mouse.down({ button: 'middle' })
    await page.mouse.move(vp.cx - 20, vp.cy - 12, { steps: 4 })
    await page.mouse.up({ button: 'middle' })
    box = await T.rect(page, '.crop-box')
    check('가운데 단추 끌기 = 보기 이동', near(box.x - b2.x, -20, 1.5) && near(box.y - b2.y, -12, 1.5), `${f3(box.x - b2.x)}, ${f3(box.y - b2.y)}`)
    // 오른쪽 아래 귀가 창 밖이면 Space + 끌기로 창 안에 들인다
    const needX = Math.min(0, vp.r - 50 - box.r)
    const needY = Math.min(0, vp.b - 50 - box.b)
    if (needX < 0 || needY < 0) {
      await page.keyboard.down('Space')
      await T.drag(page, { x: vp.cx, y: vp.cy }, { x: vp.cx + needX, y: vp.cy + needY })
      await page.keyboard.up('Space')
      box = await T.rect(page, '.crop-box')
    }
    const hx = box.r - 3
    const hy = box.b - 3
    const onHandle = await ed(([x, y]) => document.elementFromPoint(x, y)?.dataset.zone, [box.r - 3, box.b - 3])
    await T.drag(page, { x: box.r - 3, y: box.b - 3 }, { x: box.r - 3 + 20, y: box.b - 3 + 14 })
    b2 = await T.rect(page, '.crop-box')
    s = await T.snap(page)
    check('확대 상태에서 귀 끌기: 포인터만큼', onHandle === 'se' && near(b2.r - box.r, 20, 1) && near(b2.b - box.b, 14, 1) && near(b2.x, box.x, 0.6) && s.inside, `${onHandle} ${f3(b2.r - box.r)}, ${f3(b2.b - box.b)} (${hx | 0},${hy | 0})`)
    box = b2
    const grab = { x: Math.max(vp.x + 30, Math.min(vp.r - 30, box.cx)), y: Math.max(vp.y + 30, Math.min(vp.b - 30, box.cy)) }
    await T.drag(page, grab, { x: grab.x - 24, y: grab.y - 18 })
    b2 = await T.rect(page, '.crop-box')
    s = await T.snap(page)
    check('확대 상태에서 옮기기: 포인터만큼', near(b2.x - box.x, -24, 1) && near(b2.y - box.y, -18, 1) && s.inside, `${f3(b2.x - box.x)}, ${f3(b2.y - box.y)}`)
    await shot('08-crop-zoomed')
    await page.keyboard.press('0')
    await page.waitForTimeout(100)

    // ── 90도 돌리기 · 뒤집기: 틀이 그림과 같이 움직임(틀 네 귀의 원본 좌표가 그대로)
    const srcCorners = () =>
      ed(() => {
        const d = window.__ed().current()
        const g = d.params.geometry
        const G = window.__geo
        return [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          [0.3, 0.6],
        ].map(([u, v]) => G.orientedToSource(g, G.outputToOriented(g, d.width, d.height, { x: u, y: v })))
      })
    const sameSet = (a, b) => a.slice(0, 4).every((p) => b.slice(0, 4).some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 1e-6))
    const before = await srcCorners()
    const tools = page.locator('.crop-tools .icon-btn')
    await tools.nth(1).click()
    s = await T.snap(page)
    let after = await srcCorners()
    check('오른쪽 90도: 틀이 같은 그림 내용을 감쌈', s.geo.rotate90 === 1 && sameSet(before, after) && s.inside, `rotate90 ${s.geo.rotate90} 크기 ${s.out.width}×${s.out.height}`)
    await shot('09-crop-rot90')
    await tools.nth(2).click()
    after = await srcCorners()
    s = await T.snap(page)
    check('좌우 뒤집기: 같은 내용', sameSet(before, after) && s.inside && near(s.geo.straighten, 7.5, 0.35), `flipH ${s.geo.flipH} flipV ${s.geo.flipV} 기울임 ${s.geo.straighten}`)
    await tools.nth(3).click()
    after = await srcCorners()
    check('상하 뒤집기: 같은 내용', sameSet(before, after))
    await shot('10-crop-flipped')
    await tools.nth(0).click()
    await tools.nth(2).click()
    await tools.nth(3).click()
    after = await srcCorners()
    s = await T.snap(page)
    check('되돌리면 처음 틀', s.geo.rotate90 === 0 && !s.geo.flipH && !s.geo.flipV && before.every((p, i) => Math.hypot(p.x - after[i].x, p.y - after[i].y) < 1e-6), JSON.stringify(s.geo.crop))

    // ── 키보드
    await page.locator('.crop-actions .btn', { hasText: '처음으로' }).click()
    await ed(() => document.activeElement && document.activeElement.blur())
    await ed(() => window.__ed().setValue('geometry.crop', { x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, { commit: true }))
    box = await T.rect(page, '.crop-box')
    const docs = await ed(() => window.__ed().currentId)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Shift+ArrowLeft')
    b2 = await T.rect(page, '.crop-box')
    check('화살표 미세 이동(→→↓ Shift+←)', near(b2.x - box.x, -8, 0.3) && near(b2.y - box.y, 1, 0.3) && near(b2.w, box.w, 0.3) && docs === (await ed(() => window.__ed().currentId)), `${f3(b2.x - box.x)}, ${f3(b2.y - box.y)}`)
    await page.keyboard.press('Alt+ArrowRight')
    await page.keyboard.press('Alt+ArrowUp')
    const b3 = await T.rect(page, '.crop-box')
    check('Alt + 화살표 크기', near(b3.w - b2.w, 1, 0.3) && near(b3.h - b2.h, -1, 0.3) && near(b3.x, b2.x, 0.3), `${f3(b3.w - b2.w)}, ${f3(b3.h - b2.h)}`)
    await page.waitForTimeout(550)
    s = await T.snap(page)
    check('키 이동은 잠시 뒤 한 칸으로 기록', !s.dirty && s.label === '자르기', s.label)

    // ── Esc 취소
    const hiBefore = s.hi
    await page.keyboard.press('Escape')
    await page.waitForTimeout(150)
    s = await T.snap(page)
    check('Esc = 취소: 들어올 때 값으로 + 도구 끝', s.tool === 'none' && s.tab !== 'crop' && JSON.stringify(s.geo) === JSON.stringify(s0.geo) && s.hi < hiBefore, `기록 ${hiBefore} → ${s.hi}, 틀 ${JSON.stringify(s.geo.crop)}`)

    // ── Enter 적용 + 다시 들어가면 앞 틀
    await page.keyboard.press('c')
    await page.waitForTimeout(150)
    await page.locator('.crop-ratios .choice', { hasText: /^1:1$/ }).click()
    box = await T.rect(page, '.crop-box')
    await T.drag(page, { x: box.x + 2, y: box.y + 2 }, { x: box.x + box.w * 0.3, y: box.y + box.h * 0.3 })
    await T.drag(page, { x: box.r - box.w * 0.3, y: box.b - box.h * 0.3 }, { x: box.r - box.w * 0.3 - 40, y: box.b - box.h * 0.3 - 10 })
    const applied = await T.snap(page)
    const frame = await T.rect(page, '.crop-box')
    await shot('11-crop-before-apply')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(250)
    s = await T.snap(page)
    const img = await T.orientedToPage(page, [{ x: applied.geo.crop.x, y: applied.geo.crop.y }, { x: applied.geo.crop.x + applied.geo.crop.w, y: applied.geo.crop.y + applied.geo.crop.h }])
    check('Enter = 적용: 도구 끝 + 자른 결과', s.tool === 'none' && JSON.stringify(s.geo) === JSON.stringify(applied.geo) && !(await T.rect(page, '.crop-box')) && s.out.width === s.out.height, `${s.out.width}×${s.out.height}`)
    await shot('12-crop-applied')
    const px = await T.pixels(page, [{ x: (img[0].x + img[1].x) / 2, y: (img[0].y + img[1].y) / 2 }, { x: img[0].x - 6, y: (img[0].y + img[1].y) / 2 }])
    check('자른 화면: 틀 안은 그림, 밖은 비어 있음', px[0][3] > 250 && px[1][3] < 5, `안 a ${f3(px[0][3])} 밖 a ${f3(px[1][3])}`)
    await page.locator('#panel-tab-crop').click()
    await page.waitForTimeout(250)
    b2 = await T.rect(page, '.crop-box')
    s = await T.snap(page)
    check('다시 들어가면 앞 틀 그대로', near(b2.x, frame.x, 1) && near(b2.y, frame.y, 1) && near(b2.w, frame.w, 1) && near(b2.h, frame.h, 1) && JSON.stringify(s.geo) === JSON.stringify(applied.geo), `${f3(b2.x)},${f3(b2.y)} ${f3(b2.w)}×${f3(b2.h)}`)
    await shot('13-crop-reenter')
    // 취소 단추(바꾼 뒤)
    await page.locator('.crop-tools .icon-btn').nth(1).click()
    await page.locator('.crop-actions .btn', { hasText: '취소' }).click()
    s = await T.snap(page)
    check('취소 단추: 돌린 것도 되돌림', s.tool === 'none' && JSON.stringify(s.geo) === JSON.stringify(applied.geo), `rotate90 ${s.geo.rotate90}`)

    // ── 작은 틀: 손잡이를 잡을 수 있음
    await page.locator('#panel-tab-crop').click()
    await ed(() => window.__ed().setValue('geometry.aspect', null))
    await ed(() => window.__ed().setValue('geometry.crop', { x: 0.48, y: 0.48, w: 0.03, h: 0.03 }, { commit: true }))
    await page.waitForTimeout(100)
    box = await T.rect(page, '.crop-box')
    const hit = await ed(([x, y]) => document.elementFromPoint(x, y)?.dataset.zone, [box.r + 14, box.b + 14])
    const inner = await ed(([x, y]) => document.elementFromPoint(x, y)?.dataset.zone, [box.cx, box.cy])
    const hsize = await T.rect(page, '.crop-handle[data-zone="se"]')
    await T.drag(page, { x: box.r + 14, y: box.b + 14 }, { x: box.r + 14 + 50, y: box.b + 14 + 40 })
    b2 = await T.rect(page, '.crop-box')
    check('작은 틀: 밖 14px 에서 귀를 잡고 가운데는 옮기기', hit === 'se' && inner === 'move' && near(hsize.w, 44, 0.5) && near(b2.w - box.w, 50, 1.5) && near(b2.h - box.h, 40, 1.5), `틀 ${f3(box.w)}×${f3(box.h)}px 손잡이 ${f3(hsize.w)}px → ${f3(b2.w)}×${f3(b2.h)}`)
    await shot('14-crop-small')
    await page.keyboard.press('Escape')
  } catch (e) {
    check('끝까지 돎', false, String(e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : e))
  }
  check('콘솔 오류 없음', errors.length === 0, errors.slice(0, 3).join(' | '))
  await browser.close()
  const bad = T.results.filter((r) => !r.ok).length
  console.log(`\n${T.results.length - bad}/${T.results.length} 통과`)
  process.exit(bad ? 1 : 0)
})()
