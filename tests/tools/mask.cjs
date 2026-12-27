// 부분 보정 · 흰색 고르기 확인: node tests/tools/mask.cjs [1600|1200|375] [scene|nef]
const T = require('./lib.cjs')
const { check, f3 } = T
const width = Number(process.argv[2] || 1600)
const fileKey = process.argv[3] || 'scene'
const near = (a, b, tol) => Math.abs(a - b) <= tol
const RED = [255, 0.18 * 255, 0.12 * 255]

;(async () => {
  const { browser, page, errors, shot } = await T.start(width, fileKey)
  const ed = (fn, arg) => page.evaluate(fn, arg)
  // 범위 보기를 켠 것과 끈 것의 차이로 그 자리의 가중치(0..1)를 되짚는다: on = off + 0.55 w (붉은색 − off)
  const weights = async (pts) => {
    const id = await ed(() => window.__ed().activeMaskId)
    const off = await T.pixels(page, pts, { maskOverlay: null })
    const on = await T.pixels(page, pts, { maskOverlay: id })
    return pts.map((_, i) => {
      // 그림 밖은 잴 수 없다
      if (off[i][3] < 250) return NaN
      let num = 0
      let den = 0
      for (let k = 0; k < 3; k++) {
        const span = 0.55 * (RED[k] - off[i][k])
        num += (on[i][k] - off[i][k]) * span
        den += span * span
      }
      return den > 1 ? num / den : NaN
    })
  }
  const handle = (kind, n = 0) =>
    ed(
      ([kind, n]) => {
        const el = document.querySelectorAll(`.mask-handle[data-kind="${kind}"]`)[n]
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
      },
      [kind, n],
    )
  const lerp = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k })
  const list = (ws) => ws.map((w) => f3(w)).join(' ')
  // 선형: 손잡이 자리에서 100% · 50% · 0%, 가운데를 지나는 수직선 위도 50%
  const checkLinear = async (name) => {
    const a = await handle('start')
    const b = await handle('end')
    const m = await handle('move')
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    const n = { x: -(b.y - a.y) / len, y: (b.x - a.x) / len }
    const side = Math.min(120, len * 0.6)
    const pts = [lerp(a, b, -0.15), a, lerp(a, b, 0.25), m, { x: m.x + n.x * side, y: m.y + n.y * side }, { x: m.x - n.x * side, y: m.y - n.y * side }, lerp(a, b, 0.75), b, lerp(a, b, 1.15)]
    const want = [1, 1, 0.84375, 0.5, 0.5, 0.5, 0.15625, 0, 0]
    const ws = await weights(pts)
    const ok = ws.every((w, i) => Number.isNaN(w) || near(w, want[i], 0.04))
    check(name, ok && ws.filter((w) => !Number.isNaN(w)).length >= 5, `시작 앞·시작·¼·가운데·수직±·¾·끝·끝 뒤 = ${list(ws)}`)
  }
  // 원형: 축 끝(0%) · 안쪽 테두리(100%) · 그 사이(50%)
  const checkRadial = async (name) => {
    const c = await handle('move')
    const s = await T.snap(page)
    const m = s.masks.find((x) => x.id === s.activeMaskId)
    const inner = 1 - m.feather / 100
    const pts = [c]
    const want = [1]
    for (let i = 0; i < 4; i++) {
      const e = await handle('size', i)
      pts.push(lerp(c, e, inner * 0.9), lerp(c, e, inner + (1 - inner) / 2), lerp(c, e, 1.06))
      want.push(1, 0.5, 0)
    }
    const ws = await weights(pts)
    const ok = ws.every((w, i) => Number.isNaN(w) || near(w, want[i], 0.05))
    check(name, ok && ws.filter((w) => !Number.isNaN(w)).length >= 9, `가운데 + 축 4개(안·중간·밖) = ${list(ws)} (rx ${f3(m.rx)} ry ${f3(m.ry)} 기울기 ${m.angle} 부드러움 ${m.feather})`)
  }
  try {
    const s0 = await T.snap(page)
    // 끄는 거리는 그림이 화면에서 차지하는 크기에 맞춘다(1600 창 기준 1)
    const ext = await T.orientedToPage(page, [{ x: 0, y: 0 }, { x: 1, y: 0 }])
    const K = (ext[1].x - ext[0].x) / 1232
    const px = (v) => Math.round(v * K)
    await page.locator('#panel-tab-mask').click()
    await page.waitForTimeout(200)
    let s = await T.snap(page)
    check('탭을 열면 도구 mask', s.tool === 'mask')

    // ── 선형
    await page.locator('.mask-add .btn', { hasText: '선형' }).click()
    s = await T.snap(page)
    check('선형 더하기: 고른 상태 + 손잡이 셋', s.masks.length === 1 && s.activeMaskId === s.masks[0].id && !!(await handle('start')) && !!(await handle('end')) && !!(await handle('move')), JSON.stringify({ x0: s.masks[0].x0, y0: s.masks[0].y0, x1: s.masks[0].x1, y1: s.masks[0].y1 }))
    await page.locator('.mask-add .icon-btn').click()
    s = await T.snap(page)
    check('범위 보기 켜기', s.flags.maskOverlay === s.activeMaskId)
    await shot('20-mask-linear')
    await checkLinear('선형: 손잡이와 범위가 맞음(처음 자리)')
    // 끝 손잡이를 비스듬히
    let b = await handle('end')
    const hl = s.hl
    const mid = await T.drag(page, b, { x: b.x + px(140), y: b.y + px(60) }, { hold: () => T.snap(page) })
    s = await T.snap(page)
    let b2 = await handle('end')
    check('끝 손잡이 끌기: 포인터만큼 + 놓으면 한 칸', near(b2.x - b.x, px(140), 1) && near(b2.y - b.y, px(60), 1) && mid.dirty && mid.hl === hl && s.hl === hl + 1, `${f3(b2.x - b.x)}, ${f3(b2.y - b.y)} 기록 ${hl} → ${s.hl}`)
    await checkLinear('선형: 비스듬히 놓아도 맞음')
    await shot('21-mask-linear-slanted')
    let a = await handle('start')
    await T.drag(page, a, { x: a.x - px(90), y: a.y + px(40) })
    let m = await handle('move')
    await T.drag(page, m, { x: m.x + px(30), y: m.y + px(50) })
    const m2 = await handle('move')
    check('가운데 손잡이: 통째로 이동', near(m2.x - m.x, px(30), 1) && near(m2.y - m.y, px(50), 1), `${f3(m2.x - m.x)}, ${f3(m2.y - m.y)}`)
    await checkLinear('선형: 시작 · 가운데를 옮긴 뒤에도 맞음')
    // 뒤집기
    await page.locator('.panel-list-item .icon-btn').nth(0).click()
    a = await handle('start')
    b = await handle('end')
    let ws = await weights([a, b])
    s = await T.snap(page)
    check('범위 뒤집기: 시작 0% · 끝 100%', s.masks[0].invert && near(ws[0], 0, 0.04) && near(ws[1], 1, 0.04), list(ws))
    await page.locator('.panel-list-item .icon-btn').nth(0).click()

    // ── 보정 슬라이더 8개 + 효과
    const labels = await page.locator('.mask-panel .slider-label').allInnerTexts()
    check('보정 슬라이더 8개(선형)', labels.length === 8, labels.join(' '))
    await ed(() => window.__ed().setFlags({ maskOverlay: null }))
    a = await handle('start')
    b = await handle('end')
    const far = (p, q, k) => lerp(p, q, k)
    const probe = [far(a, b, -0.3), far(a, b, 1.3)]
    const before = await T.pixels(page, probe)
    await page.locator('.mask-panel .slider-range').first().focus()
    for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowLeft')
    await page.waitForTimeout(500)
    s = await T.snap(page)
    const after = await T.pixels(page, probe)
    const lum = (p) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2]
    check('노출 −0.5: 시작 쪽만 어두워짐', near(s.masks[0].adj.exposure, -0.5, 1e-9) && lum(after[0]) < lum(before[0]) - 8 && near(lum(after[1]), lum(before[1]), 2.5), `시작 쪽 ${f3(lum(before[0]))} → ${f3(lum(after[0]))}, 끝 쪽 ${f3(lum(before[1]))} → ${f3(lum(after[1]))}`)
    await shot('22-mask-linear-exposure')
    // 켜고 끄기
    await page.locator('.panel-list-item .icon-btn').nth(1).click()
    const offPx = await T.pixels(page, probe)
    s = await T.snap(page)
    check('끄기: 효과 사라짐', !s.masks[0].on && near(lum(offPx[0]), lum(before[0]), 2.5), `${f3(lum(offPx[0]))}`)
    await page.locator('.panel-list-item .icon-btn').nth(1).click()

    // ── 원형
    await page.locator('.mask-add .btn', { hasText: '원형' }).click()
    s = await T.snap(page)
    check('원형 더하기: 손잡이(가운데 · 축 4 · 돌리기 · 부드러움)', s.masks.length === 2 && s.activeMaskId === s.masks[1].id && !!(await handle('size', 3)) && !!(await handle('rotate')) && !!(await handle('feather')) && !!(await handle('pin')))
    check('보정 슬라이더 9개(원형: + 경계 부드럽게)', (await page.locator('.mask-panel .slider-label').count()) === 9)
    await ed(() => window.__ed().setFlags({ maskOverlay: window.__ed().activeMaskId }))
    await shot('23-mask-radial')
    await checkRadial('원형: 손잡이와 범위가 맞음(처음 자리)')
    // 크기 · 기울기 · 부드러움 · 자리
    let e = await handle('size', 0)
    let c = await handle('move')
    await T.drag(page, e, lerp(c, e, 1.3))
    s = await T.snap(page)
    const rx0 = 0.3
    check('축 손잡이: rx 만 1.3배', near(s.masks[1].rx / rx0, 1.3, 0.03) && near(s.masks[1].ry, 0.3, 1e-9), `rx ${f3(s.masks[1].rx)} ry ${f3(s.masks[1].ry)}`)
    let n = await handle('size', 3)
    await T.drag(page, n, lerp(c, n, 0.6))
    let k = await handle('rotate')
    const R = Math.hypot(k.x - c.x, k.y - c.y)
    const ang = (30 * Math.PI) / 180
    // 손잡이는 창 안에 있는 쪽 끝에 놓인다
    const sideOf = (k.x - c.x) * (e.x - c.x) + (k.y - c.y) * (e.y - c.y) > 0 ? 1 : -1
    await T.drag(page, k, { x: c.x + sideOf * R * Math.cos(ang), y: c.y + sideOf * R * Math.sin(ang) }, { steps: 10 })
    s = await T.snap(page)
    check('돌리기 손잡이: 시계 방향 30°', near(s.masks[1].angle, 30, 1.2), `${s.masks[1].angle} (${sideOf > 0 ? 'rx 축 끝' : '반대쪽 끝'})`)
    await checkRadial('원형: 크기 · 기울기를 바꾼 뒤에도 맞음')
    await shot('24-mask-radial-rotated')
    let f = await handle('feather')
    c = await handle('move')
    await T.drag(page, f, lerp(c, f, 1.6))
    s = await T.snap(page)
    check('부드러움 손잡이: 밖으로 끌면 줄어듦', near(s.masks[1].feather, 20, 2), `${s.masks[1].feather}`)
    await T.drag(page, c, { x: c.x - px(60), y: c.y - px(30) })
    const c2 = await handle('move')
    check('가운데 손잡이: 이동', near(c2.x - c.x, -px(60), 1) && near(c2.y - c.y, -px(30), 1), `${f3(c2.x - c.x)}, ${f3(c2.y - c.y)}`)
    await checkRadial('원형: 부드러움 · 자리를 바꾼 뒤에도 맞음')
    // Shift = 두 반지름 같이
    e = await handle('size', 0)
    const r0 = (await T.snap(page)).masks[1]
    await T.drag(page, e, lerp(c2, e, 0.8), { keys: ['Shift'] })
    const r1 = (await T.snap(page)).masks[1]
    check('Shift + 축 손잡이: 두 반지름 같은 배율', near(r1.rx / r0.rx, 0.8, 0.02) && near(r1.ry / r0.ry, 0.8, 0.02), `${f3(r1.rx / r0.rx)}, ${f3(r1.ry / r0.ry)}`)
    // 키보드
    await page.locator('.mask-handle[data-kind="move"]').focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Shift+ArrowDown')
    const c3 = await handle('move')
    const cur = await ed(() => window.__ed().currentId)
    check('손잡이 화살표 이동', near(c3.x - c2.x, 1, 0.3) && near(c3.y - c2.y, 10, 0.3) && cur === (await ed(() => window.__ed().currentId)), `${f3(c3.x - c2.x)}, ${f3(c3.y - c2.y)}`)
    await page.waitForTimeout(500)
    // 점 눌러 고르기 + O 키
    const pin = await handle('pin')
    await page.mouse.click(pin.x, pin.y)
    s = await T.snap(page)
    check('고르지 않은 것의 점을 누르면 고름(범위 보기도 따라감)', s.activeMaskId === s.masks[0].id && s.flags.maskOverlay === s.masks[0].id)
    await ed(() => document.activeElement && document.activeElement.blur())
    await page.keyboard.press('o')
    const offFlag = (await T.snap(page)).flags.maskOverlay
    await page.keyboard.press('o')
    check('O 키로 범위 보기 켜고 끄기', offFlag === null && (await T.snap(page)).flags.maskOverlay === s.masks[0].id)

    // ── 확대 · 이동 상태
    const vp = await T.rect(page, '.viewport')
    await page.mouse.move(vp.cx, vp.cy)
    await page.mouse.wheel(0, -400)
    await page.waitForTimeout(80)
    await page.mouse.wheel(0, -300)
    await page.waitForTimeout(150)
    // 빈 곳을 끌면 보기 이동
    m = await handle('move')
    const free = await ed(([x, y]) => document.elementFromPoint(x, y)?.className, [vp.cx + 37, vp.cy + px(91)])
    await T.drag(page, { x: vp.cx + 37, y: vp.cy + px(91) }, { x: vp.cx + 37 - 50, y: vp.cy + px(91) - 30 })
    let mm = await handle('move')
    s = await T.snap(page)
    check('확대 뒤 빈 곳 끌기 = 보기 이동', !s.view.fit && near(mm.x - m.x, -50, 1.5) && near(mm.y - m.y, -30, 1.5), `배율 ${f3(s.scale)} 이동 ${f3(mm.x - m.x)}, ${f3(mm.y - m.y)} 잡은 곳 ${free}`)
    await T.drag(page, mm, { x: mm.x + 24, y: mm.y - 16 })
    const mm2 = await handle('move')
    check('확대 상태에서 손잡이 끌기: 포인터만큼', near(mm2.x - mm.x, 24, 1) && near(mm2.y - mm.y, -16, 1), `${f3(mm2.x - mm.x)}, ${f3(mm2.y - mm.y)}`)
    await checkLinear('선형: 확대 · 이동 상태에서도 맞음')
    await shot('25-mask-zoomed')
    await page.keyboard.press('0')
    await page.waitForTimeout(120)

    // ── 기울임 · 자르기 · 90도 · 뒤집기 뒤에도 손잡이 = 범위, 그림과 같이 움직임
    const srcOf = () =>
      ed(() => {
        const d = window.__ed().current()
        const G = window.__geo
        return d.params.masks.map((m) => [G.orientedToSource(d.params.geometry, { x: m.x0, y: m.y0 }), G.orientedToSource(d.params.geometry, { x: m.x1, y: m.y1 })])
      })
    const src0 = await srcOf()
    const sameSrc = (x, y) => x.every((pair, i) => pair.every((p, j) => Math.hypot(p.x - y[i][j].x, p.y - y[i][j].y) < 1e-6))
    await ed(() => {
      const s = window.__ed()
      s.update((p) => ({ ...p, geometry: { ...p.geometry, straighten: 9, crop: { x: 0.12, y: 0.14, w: 0.7, h: 0.66 } } }))
      s.commit('시험')
    })
    await page.waitForTimeout(150)
    await checkLinear('선형: 기울임 9° + 자른 뒤에도 맞음')
    await shot('26-mask-tilted')
    await ed(() => window.__ed().rotate90(1))
    await page.waitForTimeout(150)
    check('오른쪽 90도: 부분 보정이 그림과 같이 돎', sameSrc(src0, await srcOf()))
    await checkLinear('선형: 90도 돌린 뒤에도 맞음')
    await ed(() => window.__ed().setActiveMask(window.__ed().current().params.masks[1].id))
    await checkRadial('원형: 90도 돌린 뒤에도 맞음')
    await shot('27-mask-rot90')
    await ed(() => window.__ed().flip('h'))
    await page.waitForTimeout(150)
    check('좌우 뒤집기: 부분 보정이 그림과 같이 뒤집힘', sameSrc(src0, await srcOf()))
    await checkRadial('원형: 뒤집은 뒤에도 맞음')
    await ed(() => window.__ed().setActiveMask(window.__ed().current().params.masks[0].id))
    await checkLinear('선형: 뒤집은 뒤에도 맞음')
    await shot('28-mask-flipped')
    // 자른 상태에서 새로 더하면 보이는 그림 가운데에
    await page.locator('.mask-add .btn', { hasText: '원형' }).click()
    const nc = await handle('move')
    const img = await ed(() => {
      const s = window.__ed()
      const st = document.querySelector('.viewport').getBoundingClientRect()
      return { x: st.left + s.box.width / 2, y: st.top + s.box.height / 2 }
    })
    const e0 = await handle('size', 0)
    check('자르고 기울인 뒤 더한 원형: 보이는 그림 가운데 + 화면에서 반듯', near(nc.x, img.x, 1.5) && near(nc.y, img.y, 1.5) && near(e0.y, nc.y, 1.5), `가운데 ${f3(nc.x)},${f3(nc.y)} / ${f3(img.x)},${f3(img.y)}`)
    await checkRadial('원형: 자른 뒤 더한 것도 맞음')
    await shot('29-mask-added-after-crop')

    // ── 최대 4개 · 지우기
    await page.locator('.mask-add .btn', { hasText: '선형' }).click()
    s = await T.snap(page)
    const disabled = await page.locator('.mask-add .btn').evaluateAll((els) => els.map((x) => x.disabled))
    check('4개면 더하기 단추가 꺼짐', s.masks.length === 4 && disabled.every(Boolean))
    await shot('30-mask-four')
    await page.locator('.panel-list-item').nth(3).locator('.icon-btn').nth(2).click()
    s = await T.snap(page)
    check('지우기', s.masks.length === 3 && s.activeMaskId === null && s.flags.maskOverlay === null && (await page.locator('.mask-panel .slider').count()) === 0)
    await page.locator('.mask-handle[data-kind="pin"]').first().focus()
    await page.keyboard.press('Enter')
    await page.locator('.mask-handle[data-kind="move"]').focus()
    await page.keyboard.press('Delete')
    s = await T.snap(page)
    check('손잡이에서 Delete = 지우기', s.masks.length === 2)
    await page.keyboard.press('Control+z')
    s = await T.snap(page)
    check('실행 취소로 되살아남', s.masks.length === 3)

    // ── 흰색 고르기
    await ed(() => {
      const s = window.__ed()
      s.resetAll()
      s.setTab('adjust')
    })
    await page.waitForTimeout(200)
    await page.keyboard.press('w')
    await page.waitForTimeout(100)
    s = await T.snap(page)
    const cursor = await ed(() => getComputedStyle(document.querySelector('.wb-pick')).cursor)
    check('W: 도구 wbpick + 십자 커서', s.tool === 'wbpick' && cursor === 'crosshair', cursor)
    // 색이 있는 곳(위쪽 = 하늘)을 무채색으로
    // scene = 하늘(파란 곳도 회색이 되는지), nef = 돌기둥(무채색이어야 할 곳)
    const spot = (await T.orientedToPage(page, [fileKey === 'nef' ? { x: 0.284, y: 0.64 } : { x: 0.22, y: 0.12 }]))[0]
    await page.mouse.move(spot.x - 30, spot.y - 10)
    await page.mouse.move(spot.x, spot.y, { steps: 3 })
    await page.waitForTimeout(200)
    const loupe = await ed(() => {
      const el = document.querySelector('.wb-loupe')
      const cv = el.querySelector('canvas')
      const d = cv.getContext('2d').getImageData(40, 40, 16, 16).data
      let a = 0
      const rgb = [0, 0, 0]
      for (let i = 0; i < d.length; i += 4) {
        a += d[i + 3] / 256
        for (let k = 0; k < 3; k++) rgb[k] += d[i + k] / 256
      }
      const r = el.getBoundingClientRect()
      return { hidden: el.hidden, a, rgb, x: r.left, y: r.top }
    })
    const under = (await T.pixels(page, [spot]))[0]
    check('돋보기: 커서 옆에 그 자리 그림', !loupe.hidden && loupe.a > 250 && loupe.rgb.every((v, i) => near(v, under[i], 12)) && loupe.x > spot.x && loupe.y > spot.y, `돋보기 ${loupe.rgb.map((v) => v.toFixed(0))} / 화면 ${under.slice(0, 3).map((v) => v.toFixed(0))}`)
    await shot('40-wb-loupe')
    const hl2 = s.hl
    await page.mouse.click(spot.x, spot.y)
    await page.waitForTimeout(200)
    s = await T.snap(page)
    // 엔진은 누른 자리 둘레(긴 변의 5/640)를 평균해 읽는다 → 화면도 같은 넓이를 평균해 잰다
    const side = Math.max(2, ((await ed(() => Math.max(window.__ed().outSize().width, window.__ed().outSize().height))) * 5) / 640 * ((await T.snap(page)).scale))
    const grid = []
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) grid.push({ x: spot.x + (i * side) / 5, y: spot.y + (j * side) / 5 })
    const around = await T.pixels(page, grid)
    const picked = [0, 1, 2].map((k) => around.reduce((sum, p) => sum + p[k], 0) / around.length)
    const spread = Math.max(picked[0], picked[1], picked[2]) - Math.min(picked[0], picked[1], picked[2])
    check('누른 자리가 무채색 + 기록 한 칸 + 도구 끝', s.tool === 'none' && s.hl === hl2 + 1 && s.label === '흰색 고르기' && spread < 6 && (s.wb.temp !== 0 || s.wb.tint !== 0), `전 ${under.slice(0, 3).map((v) => v.toFixed(0))} → 후(둘레 ${f3(side)}px 평균) ${picked.slice(0, 3).map((v) => v.toFixed(0))} (색온도 ${f3(s.wb.temp)} 색조 ${f3(s.wb.tint)})`)
    await shot('41-wb-picked')
    // 그림 밖 · Esc
    await page.keyboard.press('w')
    const vp2 = await T.rect(page, '.viewport')
    const corner = (await T.orientedToPage(page, [{ x: 0, y: 0 }]))[0]
    if (corner.y - vp2.y > 6 || corner.x - vp2.x > 6) {
      await page.mouse.click(vp2.x + 3, vp2.y + 3)
      const s3 = await T.snap(page)
      check('그림 밖을 누르면 그대로', s3.tool === 'wbpick' && s3.hl === s.hl)
    }
    await page.keyboard.press('Escape')
    check('Esc: 도구 끝', (await T.snap(page)).tool === 'none')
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
