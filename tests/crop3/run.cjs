// 자르기 탭 3차 확인(원근 슬라이더 · 자동 · 기준선): 서버 `node node_modules/.bin/vite --config tests/crop3/vite.config.ts`
//   node tests/crop3/run.cjs [1600|1200|375] [scene|4|5] [ko|en]
// 결과 그림은 tests/out/crop3/(git 제외). 4 · 5 = tests/assets/big/set/ 의 NEF(사용자 사진, 그림은 밖으로 안 나간다)
const path = require('node:path')
const fs = require('node:fs')
process.env.TOOLS_URL = process.env.TOOLS_URL || 'http://localhost:5237/'
const T = require('../tools/lib.cjs')
const { check, f3 } = T
const width = Number(process.argv[2] || 1600)
const fileKey = process.argv[3] || 'scene'
const lang = process.argv[4] || 'ko'
const OUT = path.join(__dirname, '..', 'out', 'crop3')
const near = (a, b, tol) => Math.abs(a - b) <= tol
for (const k of ['4', '5']) T.FILES[k] = path.join(T.ASSETS, 'big', 'set', `${k}.NEF`)
const KO = lang === 'ko'
const TXT = {
  auto: KO ? '자동 반듯하게' : 'Auto upright',
  level: KO ? '수평만' : 'Level only',
  guide: KO ? '기준선으로 맞추기' : 'Align with guides',
  del: KO ? '고른 선 지우기' : 'Delete line',
  clear: KO ? '모두 지우기' : 'Clear all',
  reset: KO ? '처음으로' : 'Reset',
  fail: KO ? '선을 찾지 못했어요. 기준선을 그어 주세요.' : 'No lines found. Draw guides instead.',
}
// 도로 사진(5.NEF) 기준선 — 계약서 8-5, 미리보기 1339×2005 화소
const ROAD = { W: 1339, H: 2005, v: [[50, 250, 98, 505], [25, 465, 62, 615], [95, 665, 130, 845]], h: [[665, 1100, 1240, 1045], [680, 1250, 1250, 1180]] }
const SCENE_LINES = { v: [[0.2, 0.25, 0.23, 0.7], [0.75, 0.2, 0.71, 0.72]], h: [[0.33, 0.45, 0.9, 0.47]] }

;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const { browser, page, errors } = await T.start(width, fileKey)
  const tag = `${fileKey}-${width}-${lang}`
  const shot = async (name) => {
    await page.waitForTimeout(200)
    await page.screenshot({ path: path.join(OUT, `${tag}-${name}.png`) })
  }
  const snap = () =>
    page.evaluate(async () => {
      const gs = await import('/src/ui/overlays/guideSession.ts')
      const s = window.__editor.getState()
      const d = s.current()
      const g = d.params.geometry
      const o = window.__geo.orientedSize(g, d.width, d.height)
      const st = gs.useGuideStore.getState()
      return {
        tool: s.tool,
        geo: g,
        o,
        out: window.__geo.outputSize(g, d.width, d.height),
        inside: window.__geo.cropInside(g.crop, o.width, o.height, g, 1e-7),
        ratio: (g.crop.w * o.width) / (g.crop.h * o.height),
        hi: d.historyIndex,
        hl: d.history.length,
        label: d.history[d.historyIndex].label,
        dirty: d.dirty,
        toasts: s.toasts.map((x) => x.text),
        guides: gs.currentGuides(),
        guideOn: st.on,
        active: st.active,
        strength: st.strength,
        nudge: st.nudge,
      }
    })
  // 기준선의 남은 기울기(도): 결과 평면에서 세로선은 수직, 가로선은 수평에서 벗어난 각
  const residual = (lines) =>
    page.evaluate((lines) => {
      const d = window.__editor.getState().current()
      const g = d.params.geometry
      const o = window.__geo.orientedSize(g, d.width, d.height)
      return lines.map((l) => {
        const a = window.__geo.orientedToPlane(o.width, o.height, g, { x: l.x0, y: l.y0 })
        const b = window.__geo.orientedToPlane(o.width, o.height, g, { x: l.x1, y: l.y1 })
        const dx = (b.x - a.x) * o.width
        const dy = (b.y - a.y) * o.height
        let ang = l.kind === 'v' ? Math.atan2(dx, dy) : Math.atan2(dy, dx)
        ang = ((((ang + Math.PI / 2) % Math.PI) + Math.PI) % Math.PI) - Math.PI / 2
        return Math.round(((ang * 180) / Math.PI) * 100) / 100
      })
    }, lines)
  const btn = (text) => page.locator('.crop-panel .btn', { hasText: text })
  const reset = async () => {
    if (await btn(TXT.reset).isEnabled()) await btn(TXT.reset).click()
  }
  const slider = (i) => page.locator('.crop-panel .slider-range').nth(i)
  const drawLine = async (l) => {
    const [a, b] = await T.orientedToPage(page, [{ x: l.x0, y: l.y0 }, { x: l.x1, y: l.y1 }])
    await T.drag(page, a, b, { steps: 6 })
    await page.waitForTimeout(120)
  }
  const endsOnImage = async () => {
    const s = await snap()
    const want = await T.orientedToPage(page, s.guides.flatMap((g) => [{ x: g.x0, y: g.y0 }, { x: g.x1, y: g.y1 }]))
    const got = await page.evaluate(() => [...document.querySelectorAll('.guide-end')].map((el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } }))
    let worst = 0
    want.forEach((w, i) => (worst = Math.max(worst, Math.hypot(w.x - got[i].x, w.y - got[i].y))))
    return { n: got.length, worst }
  }
  const lines = fileKey === '5'
    ? [...ROAD.v.map((l) => ({ x0: l[0] / ROAD.W, y0: l[1] / ROAD.H, x1: l[2] / ROAD.W, y1: l[3] / ROAD.H, kind: 'v' })), ...ROAD.h.map((l) => ({ x0: l[0] / ROAD.W, y0: l[1] / ROAD.H, x1: l[2] / ROAD.W, y1: l[3] / ROAD.H, kind: 'h' }))]
    : [...SCENE_LINES.v.map((l) => ({ x0: l[0], y0: l[1], x1: l[2], y1: l[3], kind: 'v' })), ...SCENE_LINES.h.map((l) => ({ x0: l[0], y0: l[1], x1: l[2], y1: l[3], kind: 'h' }))]

  try {
    if (!KO) await page.evaluate(async () => (await import('/src/ui/i18n.ts')).setLang('en'))
    await page.locator('#panel-tab-crop').click()
    await page.waitForTimeout(300)
    let s = await snap()
    check('자르기 탭', s.tool === 'crop')
    await shot('01-panel')

    // ── 슬라이더: 수직 원근
    const h0 = s.hl
    await slider(1).focus()
    for (let i = 0; i < 8; i++) await page.keyboard.press('Shift+ArrowRight')
    s = await snap()
    check('수직 원근 키보드 +8° (끄는 중: 기록 안 늘어남)', near(s.geo.vertical, 8, 1e-9) && s.hl === h0 && s.dirty, `v ${s.geo.vertical} hl ${s.hl}`)
    await page.waitForTimeout(600)
    s = await snap()
    check('놓으면 기록 한 칸 「원근」', s.hl === h0 + 1 && !s.dirty && s.label.ko === '원근', `${s.label.ko} hl ${s.hl}`)
    check('틀이 그림 안 · 비율 유지', s.inside && near(s.ratio, s.o.width / s.o.height, 1e-3), `틀 ${f3(s.geo.crop.w)}×${f3(s.geo.crop.h)} 비율 ${f3(s.ratio)}`)
    await slider(2).focus()
    for (let i = 0; i < 6; i++) await page.keyboard.press('Shift+ArrowLeft')
    await page.waitForTimeout(600)
    s = await snap()
    check('수평 원근 −6°', near(s.geo.horizontal, -6, 1e-9) && near(s.geo.vertical, 8, 1e-9) && s.inside && s.hl === h0 + 2, `h ${s.geo.horizontal} 틀 ${f3(s.geo.crop.w)}×${f3(s.geo.crop.h)}`)
    await shot('02-persp-v8-h-6')
    // 마우스로 끌기: 끄는 동안 기록 없음, 놓으면 한 칸
    const r1 = await slider(1).boundingBox()
    const held = await T.drag(page, { x: r1.x + r1.width * (38 / 60), y: r1.y + r1.height / 2 }, { x: r1.x + r1.width * 0.15, y: r1.y + r1.height / 2 }, { hold: snap })
    s = await snap()
    check('수직 원근 마우스 끌기', held.dirty && held.hl === h0 + 2 && s.hl === h0 + 3 && !s.dirty && s.geo.vertical < -15 && s.inside, `끄는 중 hl ${held.hl} → ${s.hl}, v ${s.geo.vertical}`)
    await slider(1).dblclick()
    await page.waitForTimeout(100)
    await slider(2).dblclick()
    await page.waitForTimeout(100)
    s = await snap()
    check('더블클릭 = 0', s.geo.vertical === 0 && s.geo.horizontal === 0 && s.inside, `v ${s.geo.vertical} h ${s.geo.horizontal} 틀 ${f3(s.geo.crop.w)}×${f3(s.geo.crop.h)}`)

    // ── 처음으로
    await reset()
    s = await snap()
    check('처음으로', s.geo.vertical === 0 && s.geo.horizontal === 0 && s.geo.straighten === 0 && s.geo.crop.w === 1)

    // ── 자동
    const before = s
    await btn(TXT.auto).click()
    await page.waitForTimeout(300)
    s = await snap()
    const autoOk = !s.toasts.includes(TXT.fail)
    console.log(`     자동 반듯하게: ${autoOk ? `기울임 ${s.geo.straighten} 수직 ${s.geo.vertical} 수평 ${s.geo.horizontal}` : '선을 못 찾음'}`)
    if (autoOk) {
      const changed = s.geo.straighten !== 0 || s.geo.vertical !== 0 || s.geo.horizontal !== 0
      check('자동 반듯하게 → 기록 한 칸', changed ? s.hl === before.hl + 1 && !s.dirty && s.label.ko === '자동 반듯하게' && s.inside : s.hl === before.hl, `${s.label.ko} hl ${before.hl} → ${s.hl} 틀 ${f3(s.geo.crop.w)}×${f3(s.geo.crop.h)}`)
      check('자동은 원근을 3° 안으로', Math.abs(s.geo.vertical) <= 3.001 && Math.abs(s.geo.horizontal) <= 3.001, `v ${s.geo.vertical} h ${s.geo.horizontal}`)
      await shot('03-auto')
      if (changed) {
        await page.keyboard.press('Control+z')
        await page.waitForTimeout(150)
        s = await snap()
        check('실행 취소 한 번 = 자동 한 번', s.geo.straighten === 0 && s.geo.vertical === 0 && s.geo.horizontal === 0 && s.geo.crop.w === 1 && s.tool === 'crop', JSON.stringify(s.geo))
      }
      await btn(TXT.level).click()
      await page.waitForTimeout(300)
      s = await snap()
      check('수평만 → 원근 0', s.geo.vertical === 0 && s.geo.horizontal === 0 && s.inside, `기울임 ${s.geo.straighten} ${s.label.ko}`)
      await shot('04-level')
      await reset()
    } else {
      const nudged = await page.locator('.crop-guide-toggle[data-nudge]').count()
      check('자동 실패: 알림 + 기준선 단추 돋보임 + 값 그대로', nudged === 1 && s.nudge && s.hl === before.hl && s.geo.straighten === 0, s.toasts.join(' / '))
      await shot('03-auto-fail')
      await page.locator('.toast-action').first().click()
      await page.waitForTimeout(150)
      s = await snap()
      check('알림의 「기준선 긋기」 → 선 긋기 모드', s.guideOn && !s.nudge)
      await btn(TXT.guide).click()
    }
    await page.evaluate(() => window.__editor.getState().toasts.forEach((x) => window.__editor.getState().dismissToast(x.id)))

    // ── 기준선
    await btn(TXT.guide).click()
    await page.waitForTimeout(150)
    s = await snap()
    check('기준선 모드 켬', s.guideOn && s.strength === 35)
    await shot('05-guide-empty')
    const g0 = s
    await drawLine(lines[0])
    s = await snap()
    check('선 하나: 아직 안 맞춤', s.guides.length === 1 && s.guides[0].kind === lines[0].kind && s.hl === g0.hl && s.geo.straighten === 0, `kind ${s.guides[0] && s.guides[0].kind}`)
    for (const l of lines.slice(1)) await drawLine(l)
    s = await snap()
    const kinds = s.guides.map((g) => g.kind).join('')
    check(`선 ${lines.length}개 → 바로 풀어 넣음`, s.guides.length === lines.length && kinds === lines.map((l) => l.kind).join('') && s.hl === g0.hl + lines.length - 1 && s.label.ko === '기준선 맞추기' && s.inside && !s.dirty, `kinds ${kinds} 기울임 ${s.geo.straighten} 수직 ${s.geo.vertical} 수평 ${s.geo.horizontal} 틀 ${f3(s.geo.crop.w)}×${f3(s.geo.crop.h)}`)
    // 그은 자리가 맞게 저장됐는가(화면 끌기 → 그림 좌표)
    let worstPt = 0
    s.guides.forEach((g, i) => (worstPt = Math.max(worstPt, Math.abs(g.x0 - lines[i].x0), Math.abs(g.y0 - lines[i].y0), Math.abs(g.x1 - lines[i].x1), Math.abs(g.y1 - lines[i].y1))))
    check('그은 선의 그림 좌표', worstPt < 0.004, `최대 차 ${worstPt.toFixed(5)}`)
    let e = await endsOnImage()
    check('보정 뒤에도 선이 그림에 붙어 있음', e.n === lines.length * 2 && e.worst < 1, `끝점 ${e.n}개, 최대 ${f3(e.worst)}px`)
    console.log(`     세기 35%: 기울임 ${s.geo.straighten} 수직 ${s.geo.vertical} 수평 ${s.geo.horizontal} 결과 ${s.out.width}×${s.out.height} 남은 기울기 ${JSON.stringify(await residual(lines))}`)
    await shot('06-guides-35')
    const at35 = s
    // 세기 100
    const strengthSlider = page.locator('.crop-guides .slider-range')
    await strengthSlider.focus()
    await page.keyboard.press('End')
    await page.waitForTimeout(600)
    s = await snap()
    check('세기 100% → 원근이 더 셈 · 기록 한 칸', s.strength === 100 && Math.abs(s.geo.vertical) >= Math.abs(at35.geo.vertical) && s.hl === at35.hl + 1 && s.inside && !s.dirty, `수직 ${at35.geo.vertical} → ${s.geo.vertical}`)
    const res100 = await residual(lines)
    console.log(`     세기 100%: 기울임 ${s.geo.straighten} 수직 ${s.geo.vertical} 수평 ${s.geo.horizontal} 결과 ${s.out.width}×${s.out.height} 남은 기울기 ${JSON.stringify(res100)}`)
    e = await endsOnImage()
    check('세기 100% 에서도 선이 그림에 붙어 있음', e.worst < 1, `최대 ${f3(e.worst)}px`)
    await shot('07-guides-100')

    // 선을 눌러 고르고 끝점 끌어 고치기
    const hitOf = (id) => page.evaluate((id) => { const el = document.querySelector(`.guide-hit[data-guide="${id}"]`); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } }, id)
    check('새로 그은 선은 고르지 않은 채(끝점이 다음 선을 가로채지 않게)', s.active === null && (await page.locator('[data-guide-end]').count()) === 0)
    const h1 = await hitOf(s.guides[0].id)
    await page.mouse.click(h1.x, h1.y)
    const firstEnd = await T.rect(page, '[data-guide-end]')
    const hEnd = s.hl
    await T.drag(page, { x: firstEnd.cx, y: firstEnd.cy }, { x: firstEnd.cx + 14, y: firstEnd.cy - 9 })
    await page.waitForTimeout(150)
    s = await snap()
    check('끝점 끌어 고치기 → 다시 풀고 기록 한 칸', s.active === s.guides[0].id && (Math.abs(s.guides[0].x0 - lines[0].x0) > 1e-4 || Math.abs(s.guides[0].y0 - lines[0].y0) > 1e-4) && s.hl === hEnd + 1, `(${f3(s.guides[0].x0)}, ${f3(s.guides[0].y0)})`)
    // 선 고르고 Delete
    const lastId = s.guides[s.guides.length - 1].id
    const hit = await hitOf(lastId)
    await page.mouse.click(hit.x, hit.y)
    s = await snap()
    const sel = s.active === lastId
    await page.keyboard.press('Delete')
    await page.waitForTimeout(150)
    s = await snap()
    check('선 고르고 Delete', sel && s.guides.length === lines.length - 1 && s.active === null && s.tool === 'crop', `남은 선 ${s.guides.length}`)
    // 고른 선 지우기 단추
    const h2 = await hitOf(s.guides[0].id)
    await page.mouse.click(h2.x, h2.y)
    await btn(TXT.del).click()
    await page.waitForTimeout(150)
    s = await snap()
    check('「고른 선 지우기」 단추', s.guides.length === lines.length - 2)
    // 가득 차면 알림
    await btn(TXT.clear).click()
    s = await snap()
    const keepGeo = s.geo
    check('모두 지우기(보정 값은 그대로)', s.guides.length === 0)
    for (let i = 0; i < 5; i++) await drawLine({ x0: 0.3 + i * 0.09, y0: 0.3, x1: 0.31 + i * 0.09, y1: 0.6 })
    s = await snap()
    check('세로선은 4개까지', s.guides.length === 4 && s.guides.every((g) => g.kind === 'v') && s.toasts.length > 0, s.toasts.join(' / '))
    await shot('08-guides-full')
    // 90도 돌리기: 선이 그림을 따라간다
    await page.locator('.crop-tools .icon-btn').nth(1).click()
    await page.waitForTimeout(300)
    s = await snap()
    e = await endsOnImage()
    check('90도 돌리면 선도 같이(세로 ↔ 가로)', s.guides.every((g) => g.kind === 'h') && e.worst < 1 && s.inside, `최대 ${f3(e.worst)}px`)
    await page.locator('.crop-tools .icon-btn').nth(0).click()
    await page.waitForTimeout(300)
    // Esc = 모드만 끝
    await page.keyboard.press('Escape')
    s = await snap()
    check('Esc 는 선 긋기만 끝냄', !s.guideOn && s.tool === 'crop' && s.guides.length === 4)
    // 처음으로
    await reset()
    s = await snap()
    check('처음으로 → 원근 · 기준선도', s.guides.length === 0 && s.geo.straighten === 0 && s.geo.vertical === 0 && s.geo.horizontal === 0 && s.geo.crop.w === 1 && s.geo.rotate90 === 0, JSON.stringify(keepGeo.crop))

    // ── 결과 보기: 선을 다시 긋고 35% · 100% 를 적용한 그림
    await btn(TXT.guide).click()
    for (const l of lines) await drawLine(l)
    for (const pct of [35, 100]) {
      await page.locator('.crop-guides .slider-range').focus()
      await page.keyboard.press(pct === 100 ? 'End' : 'Home')
      if (pct === 35) for (let i = 0; i < 35; i++) await page.keyboard.press('ArrowRight')
      await page.waitForTimeout(600)
      s = await snap()
      console.log(`     적용 ${pct}%: 기울임 ${s.geo.straighten} 수직 ${s.geo.vertical} 수평 ${s.geo.horizontal} 결과 ${s.out.width}×${s.out.height} 남은 기울기 ${JSON.stringify(await residual(lines))}`)
      await shot(`09-crop-view-${pct}`)
      await page.keyboard.press('Escape')
      await page.keyboard.press('Enter')
      await page.waitForTimeout(500)
      await shot(`10-applied-${pct}`)
      await page.locator('#panel-tab-crop').click()
      await page.waitForTimeout(300)
      s = await snap()
      if (pct === 35) {
        check('적용하고 다시 들어오면 기준선은 비어 있음(한 판 상태)', s.guides.length === 0 && !s.guideOn && s.tool === 'crop')
        await reset()
        await btn(TXT.guide).click()
        for (const l of lines) await drawLine(l)
      }
    }
    check('콘솔 오류 없음', errors.length === 0, errors.slice(0, 3).join(' | '))
  } catch (err) {
    check('실행', false, String(err && err.stack ? err.stack : err))
    await shot('99-error').catch(() => {})
  } finally {
    await browser.close()
    const bad = T.results ? T.results.filter((r) => !r.ok).length : 0
    process.exitCode = bad ? 1 : 0
  }
})()
