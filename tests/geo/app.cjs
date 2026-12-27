// 앱에서 원근 확인: TOOLS_URL=http://localhost:5231/ node tests/geo/app.cjs [1600|1200|375] [scene|nef]
//   자르기 틀(cropSession.setPerspective · setTilt)이 원근에서도 그림 안에 있고, 끌기 · 비율 · 돌리기 · 부분 보정 · 흰색 고르기가 같은 좌표를 따르는지
const path = require('node:path')
const fs = require('node:fs')
const T = require('../tools/lib.cjs')
const { check, f3 } = T
const width = Number(process.argv[2] || 1600)
const fileKey = process.argv[3] || 'scene'
const OUT = path.join(__dirname, '..', 'out', 'geo')
const near = (a, b, tol) => Math.abs(a - b) <= tol

;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const { browser, page, errors } = await T.start(width, fileKey)
  const shot = async (name) => {
    await page.waitForTimeout(150)
    await page.screenshot({ path: path.join(OUT, `app-${fileKey}-${width}-${name}.png`) })
  }
  // 편집값 + 틀이 그림 안인지(원근까지 넣어) + 틀 가운데가 보는 그림 자리
  const snap = () =>
    page.evaluate(() => {
      const s = window.__editor.getState()
      const d = s.current()
      const g = d.params.geometry
      const o = window.__geo.orientedSize(g, d.width, d.height)
      const c = window.__geo.orientedToSource(g, window.__geo.outputToOriented(g, d.width, d.height, { x: 0.5, y: 0.5 }))
      return {
        tool: s.tool,
        geo: g,
        o,
        out: window.__geo.outputSize(g, d.width, d.height),
        inside: window.__geo.cropInside(g.crop, o.width, o.height, g, 1e-7),
        ratio: (g.crop.w * o.width) / (g.crop.h * o.height),
        center: c,
        hl: d.history.length,
        label: d.history[d.historyIndex].label.ko,
        dirty: d.dirty,
        masks: d.params.masks,
        wb: d.params.wb,
      }
    })
  const session = (fn, ...args) => page.evaluate(async ({ fn, args }) => (await import('/src/ui/overlays/cropSession.ts'))[fn](...args), { fn, args })
  // 화면의 틀 네 귀가 그림(방향 잡은 그림 0..1) 안인가 — 화면 좌표 → 그림 좌표를 앱의 변환으로
  const boxInImage = () =>
    page.evaluate(async () => {
      const vm = await import('/src/ui/viewMath.ts')
      const m = vm.currentViewMap()
      const r = document.querySelector('.crop-box').getBoundingClientRect()
      const st = document.querySelector('.viewport').getBoundingClientRect()
      const pts = [
        [r.left, r.top],
        [r.right, r.top],
        [r.right, r.bottom],
        [r.left, r.bottom],
      ].map(([x, y]) => m.screenToOriented({ x: x - st.left, y: y - st.top }))
      const eps = 2 / Math.max(m.oriented.width, m.oriented.height) + 1.5 / Math.max(1, m.imageRect.width)
      return { pts, ok: pts.every((p) => p.x >= -eps && p.x <= 1 + eps && p.y >= -eps && p.y <= 1 + eps) }
    })
  try {
    await page.locator('#panel-tab-crop').click()
    await page.waitForTimeout(200)
    const s0 = await snap()
    check('자르기 도구', s0.tool === 'crop' && s0.geo.vertical === 0 && s0.geo.horizontal === 0)
    await shot('01-open')

    // ── 원근 걸기: 틀은 중심 · 비율을 지키며 줄어든다
    await session('setPerspective', 15.84, 0)
    let s = await snap()
    let bi = await boxInImage()
    check('setPerspective(15.84, 0): 값이 들어가고 틀이 그림 안', s.geo.vertical === 15.84 && s.inside && bi.ok, `틀 ${f3(s.geo.crop.w)}×${f3(s.geo.crop.h)} 비 ${f3(s.ratio)}`)
    check('비율 · 중심 유지', near(s.ratio, s0.ratio, 1e-6) && near(s.center.x, s0.center.x, 1e-6) && near(s.center.y, s0.center.y, 1e-6), `비 ${f3(s0.ratio)} → ${f3(s.ratio)}, 중심 ${f3(s.center.x)},${f3(s.center.y)}`)
    check('끄는 중에는 기록 안 함', s.dirty && s.hl === s0.hl)
    await shot('02-vertical-15.84')
    await session('straightenTo', 6.7)
    s = await snap()
    bi = await boxInImage()
    check('기울임 6.7 을 더해도 그림 안 · 비율 유지', s.geo.straighten === 6.7 && s.inside && bi.ok && near(s.ratio, s0.ratio, 1e-6), `틀 ${f3(s.geo.crop.w)}×${f3(s.geo.crop.h)}`)
    await shot('03-vertical+straighten')
    await session('commitCrop', 'perspective')
    s = await snap()
    check('놓으면 기록 한 칸(원근)', !s.dirty && s.hl === s0.hl + 1 && s.label === '원근', s.label)
    // 화면에서 틀 안은 그림(불투명), 그림 밖(보이는 범위의 귀)은 비어 있음
    const box = await T.rect(page, '.crop-box')
    const px = await T.pixels(page, [
      { x: box.x + 3, y: box.y + 3 },
      { x: box.r - 3, y: box.y + 3 },
      { x: box.r - 3, y: box.b - 3 },
      { x: box.x + 3, y: box.b - 3 },
      { x: box.cx, y: box.cy },
    ])
    check('틀 네 귀 · 가운데 화소가 그림', px.every((p) => p[3] > 250), px.map((p) => Math.round(p[3])).join(','))

    // ── 되돌리면 틀도 돌아온다
    await session('setTilt', { straighten: 0, vertical: 0, horizontal: 0 })
    s = await snap()
    check('값을 0 으로 되돌리면 처음 틀', s.geo.crop.x === 0 && s.geo.crop.y === 0 && s.geo.crop.w === 1 && s.geo.crop.h === 1, JSON.stringify(s.geo.crop))
    await session('commitCrop', 'perspective')

    // ── 자동이 쓰는 한 번에 넣기 + 한계
    await session('setTilt', { straighten: 7.15, vertical: 2.5 })
    s = await snap()
    check('setTilt({ straighten: 7.15, vertical: 2.5 })', s.geo.straighten === 7.15 && s.geo.vertical === 2.5 && s.geo.horizontal === 0 && s.inside, `틀 ${f3(s.geo.crop.w)}×${f3(s.geo.crop.h)}`)
    await shot('04-auto-7.15-2.5')
    await session('setPerspective', 99, -99)
    s = await snap()
    check('한계 ±30', s.geo.vertical === 30 && s.geo.horizontal === -30 && s.inside && (await boxInImage()).ok, `${s.geo.vertical}, ${s.geo.horizontal} 틀 ${f3(s.geo.crop.w)}×${f3(s.geo.crop.h)}`)
    await shot('05-limit-30')
    await session('setPerspective', 12, -8)
    await session('commitCrop', 'perspective')
    s = await snap()
    check('수직 12 · 수평 −8', s.geo.vertical === 12 && s.geo.horizontal === -8 && s.inside)
    await shot('06-both')

    // ── 손으로 끌기: 원근에서도 그림 밖으로 안 나간다
    let b = await T.rect(page, '.crop-box')
    await T.drag(page, { x: b.r - 3, y: b.b - 3 }, { x: b.r - 3 - b.w * 0.4, y: b.b - 3 - b.h * 0.4 })
    let b2 = await T.rect(page, '.crop-box')
    s = await snap()
    check('귀를 끌어 줄이기', s.inside && near(b2.w, b.w * 0.6, 3) && near(b2.h, b.h * 0.6, 3), `${f3(b2.w)}×${f3(b2.h)}`)
    for (const [dx, dy, name] of [[3000, 3000, '오른쪽 아래'], [-3000, -3000, '왼쪽 위'], [3000, -3000, '오른쪽 위'], [-3000, 3000, '왼쪽 아래']]) {
      b = await T.rect(page, '.crop-box')
      await T.drag(page, { x: b.cx, y: b.cy }, { x: b.cx + dx, y: b.cy + dy })
      s = await snap()
      const bb = await T.rect(page, '.crop-box')
      const ok = await boxInImage()
      check(`멀리 옮기기(${name}): 그림 안에서 멈춤 · 크기 그대로`, s.inside && ok.ok && near(bb.w, b.w, 1) && near(bb.h, b.h, 1), `틀 ${f3(s.geo.crop.x)},${f3(s.geo.crop.y)}`)
    }
    await shot('07-moved')
    b = await T.rect(page, '.crop-box')
    await T.drag(page, { x: b.x + 2, y: b.y + 2 }, { x: -800, y: -800 })
    await T.drag(page, { x: (await T.rect(page, '.crop-box')).r - 2, y: (await T.rect(page, '.crop-box')).b - 2 }, { x: 5000, y: 5000 })
    s = await snap()
    check('귀를 밖으로 끌어 키우기: 그림 안에서 멈춤', s.inside && (await boxInImage()).ok, `틀 ${f3(s.geo.crop.w)}×${f3(s.geo.crop.h)}`)
    await shot('08-grown')

    // ── 비율
    await page.locator('.crop-ratios .choice', { hasText: /^1:1$/ }).click()
    await page.waitForTimeout(100)
    s = await snap()
    check('비율 1:1: 그림 안 · 정사각형', s.inside && near(s.ratio, 1, 1e-4) && (await boxInImage()).ok, `${s.out.width}×${s.out.height}`)
    await shot('09-square')

    // ── 틀 밖을 끌어 기울임(원근이 걸린 채)
    b = await T.rect(page, '.crop-box')
    const vp = await T.rect(page, '.viewport')
    const before = s.geo.straighten
    await T.drag(page, { x: vp.x + 12, y: vp.y + vp.h * 0.5 }, { x: vp.x + 12, y: vp.y + vp.h * 0.5 - 60 })
    s = await snap()
    check('틀 밖 끌기 = 기울임(원근은 그대로) · 그림 안', s.geo.straighten !== before && s.geo.vertical === 12 && s.geo.horizontal === -8 && s.inside && (await boxInImage()).ok, `${before} → ${s.geo.straighten}`)

    // ── 90도 돌리기 · 뒤집기: 틀이 같은 그림 내용을 본다
    const c0 = s.center
    await page.evaluate(() => window.__editor.getState().rotate90(1))
    await page.waitForTimeout(150)
    s = await snap()
    check('오른쪽 90도: 같은 내용 · 그림 안', near(s.center.x, c0.x, 1e-6) && near(s.center.y, c0.y, 1e-6) && s.inside && (await boxInImage()).ok, `수직 ${f3(s.geo.vertical)} 수평 ${f3(s.geo.horizontal)} 기울임 ${f3(s.geo.straighten)}`)
    await shot('10-rotated')
    await page.evaluate(() => window.__editor.getState().flip('h'))
    await page.waitForTimeout(150)
    s = await snap()
    check('좌우 뒤집기: 같은 내용 · 그림 안', near(s.center.x, c0.x, 1e-6) && near(s.center.y, c0.y, 1e-6) && s.inside && (await boxInImage()).ok, `수직 ${f3(s.geo.vertical)} 수평 ${f3(s.geo.horizontal)}`)
    await page.evaluate(() => window.__editor.getState().flip('h'))
    await page.evaluate(() => window.__editor.getState().rotate90(-1))
    await page.waitForTimeout(150)
    s = await snap()
    check('되돌리면 처음 값', near(s.geo.vertical, 12, 1e-9) && near(s.geo.horizontal, -8, 1e-9) && near(s.center.x, c0.x, 1e-6), `수직 ${s.geo.vertical} 수평 ${s.geo.horizontal}`)

    // ── 적용: 자른 결과 화면
    await page.keyboard.press('Enter')
    await page.waitForTimeout(300)
    s = await snap()
    const corners = await T.orientedToPage(page, [{ x: s.center.x, y: s.center.y }])
    void corners
    const vp2 = await T.rect(page, '.viewport')
    const mid = await T.pixels(page, [{ x: vp2.cx, y: vp2.cy }])
    check('Enter = 적용: 도구 끝 · 가운데는 그림', s.tool !== 'crop' && mid[0][3] > 250, `${s.out.width}×${s.out.height}`)
    await shot('11-applied')

    // ── 부분 보정: 손잡이와 실제 범위(겹쳐 보기 색)가 같은 자리
    await page.locator('#panel-tab-mask').click()
    await page.waitForTimeout(150)
    await page.locator('.mask-add .btn', { hasText: '원형' }).click()
    await page.waitForTimeout(250)
    s = await snap()
    const m = s.masks[s.masks.length - 1]
    const want = (await T.orientedToPage(page, [{ x: m.x0, y: m.y0 }]))[0]
    const pin = await T.rect(page, '.mask-handle[data-kind="move"]')
    check('부분 보정 손잡이 = 식의 자리', !!pin && near(pin.cx, want.x, 1.5) && near(pin.cy, want.y, 1.5), pin ? `${f3(pin.cx)},${f3(pin.cy)} / ${f3(want.x)},${f3(want.y)}` : '없음')
    // 범위 안팎의 겹쳐 보기 색: 중심은 붉게, 타원 축 끝의 1.4배 밖은 그대로
    const edgePts = await T.orientedToPage(page, [
      { x: m.x0, y: m.y0 },
      { x: m.x0 + m.rx * 1.5, y: m.y0 },
      { x: m.x0 - m.rx * 1.5, y: m.y0 },
      { x: m.x0, y: m.y0 + m.ry * 1.5 },
      { x: m.x0, y: m.y0 - m.ry * 1.5 },
    ])
    const on = await T.pixels(page, edgePts, { maskOverlay: m.id })
    const off = await T.pixels(page, edgePts, { maskOverlay: null })
    const dr = on.map((p, i) => p[0] - off[i][0] - (p[2] - off[i][2]))
    check('겹쳐 보기: 중심은 물들고 범위 밖은 그대로', dr[0] > 20 && dr.slice(1).every((v) => Math.abs(v) < 6), dr.map((v) => f3(v)).join(' '))
    await shot('12-mask')

    // ── 흰색 고르기: 누른 자리의 색으로 맞춘다(원근이 걸린 채)
    await page.keyboard.press('Escape')
    await page.evaluate(() => window.__editor.getState().setTool('wbpick'))
    await page.waitForTimeout(150)
    const vp3 = await T.rect(page, '.viewport')
    const at = { x: vp3.cx + vp3.w * 0.12, y: vp3.cy - vp3.h * 0.1 }
    const pre = (await T.pixels(page, [at]))[0]
    await page.mouse.click(at.x, at.y)
    await page.waitForTimeout(300)
    const post = (await T.pixels(page, [at]))[0]
    const spread = (p) => Math.max(p[0], p[1], p[2]) - Math.min(p[0], p[1], p[2])
    s = await snap()
    check('흰색 고르기: 누른 자리가 무채색 쪽으로', spread(post) <= Math.max(6, spread(pre) * 0.5), `전 ${pre.slice(0, 3).map(Math.round)} → 후 ${post.slice(0, 3).map(Math.round)} (색온도 ${s.wb.temp} 색조 ${s.wb.tint})`)
    await shot('13-wbpick')
  } catch (e) {
    check('끝까지 돎', false, String(e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : e))
  }
  check('콘솔 오류 없음', errors.length === 0, errors.slice(0, 3).join(' | '))
  await browser.close()
  const bad = T.results.filter((r) => !r.ok).length
  console.log(`\n${T.results.length - bad}/${T.results.length} 통과`)
  process.exit(bad ? 1 : 0)
})()
