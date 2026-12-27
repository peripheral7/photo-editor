// 2차 통합 흐름: 열기 → 자동 → 필터 → 조정 → 자르기 → 부분 → 스포이드 → 기록 → 전후 → 내보내기 → 새로 고침
//   node tests/integrate2/flow.cjs <scene|nef> <1600|1200|375>      (INT_URL 로 주소 바꾸기)
const path = require('node:path')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const L = require('./lib.cjs')
const { check, f3 } = L

const URL = process.env.INT_URL || 'http://localhost:5295/'
const which = process.argv[2] === 'nef' ? 'nef' : 'scene'
const width = Number(process.argv[3] || 1600)
const narrow = width <= 760
const tag = `${which}-${width}`
const DL = path.join(L.OUT, 'files')

const info = (file) => JSON.parse(execFileSync('python3', [path.join(L.ROOT, 'tests', 'export', 'inspect.py'), 'info', file], { encoding: 'utf8' }))[0]

;(async () => {
  fs.mkdirSync(DL, { recursive: true })
  const { browser, page, errors, outside } = await L.boot(URL, { width, height: narrow ? 780 : 1000, touch: narrow })
  const ed = (fn, arg) => page.evaluate(fn, arg)
  const shot = (name) => L.shot(page, `${tag}-${name}`)
  const tab = async (name) => {
    await page.locator('.panel-tabs .tab, .panel .tabs .tab', { hasText: new RegExp(`^${name}$`) }).first().click()
    await page.waitForTimeout(350)
  }
  const section = (title) => page.locator('.section', { has: page.locator('.section-title', { hasText: new RegExp(`^${title}$`) }) })
  const openSection = async (title) => {
    const s = section(title)
    await s.scrollIntoViewIfNeeded()
    if ((await s.getAttribute('data-collapsed')) !== null) await s.locator('.section-toggle').click()
    await page.waitForTimeout(150)
    return s
  }
  /** 값 칸에 숫자를 적어 넣는다 */
  const setNum = async (scope, label, value) => {
    const box = scope.locator(`input[aria-label="${label} 값"]`).first()
    await box.scrollIntoViewIfNeeded()
    await box.fill(String(value))
    await box.press('Enter')
    await page.waitForTimeout(120)
  }
  /** 위 띠 단추(좁은 화면은 더 보기 차림) */
  const bar = async (label) => {
    const btn = page.locator(`.topbar .icon-btn[aria-label="${label}"]`)
    if (await btn.isVisible()) return btn.click()
    await page.locator('.topbar .icon-btn[aria-label="더 보기"]').click()
    await page.locator('.menu-item', { hasText: label }).click()
  }
  const noOverflow = async (where) => {
    const l = await L.layout(page)
    check(`${where}: 가로 넘침 없음`, l.scrollW <= l.clientW, `${l.scrollW}/${l.clientW}${l.clipped.length ? ' 잘린 글 ' + l.clipped.join(' , ') : ''}`)
  }

  try {
    // ── 열기
    const t0 = Date.now()
    await L.openFiles(page, [L.FILES[which]])
    let s = await L.st(page)
    check('열림', s.doc.status === 'ready', `${s.doc.kind} ${s.doc.w}×${s.doc.h} ${((Date.now() - t0) / 1000).toFixed(1)}초`)
    check('새로 연 사진에는 자동 · 필터 · LUT 가 걸려 있지 않음', s.doc.params.look.id === null && s.doc.params.lut.id === null && s.doc.auto.concept === null, JSON.stringify({ look: s.doc.params.look, auto: s.doc.auto.concept }))
    const base = await ed(() => JSON.parse(JSON.stringify(window.__editor.getState().current().params)))
    await shot('01-open')
    await noOverflow('열기')

    // ── 자동
    await tab('자동')
    await page.waitForTimeout(900)
    await page.locator('.auto-card', { hasText: '균형' }).click()
    await page.waitForTimeout(300)
    s = await L.st(page)
    check('자동 「균형」 걸림', s.doc.auto.concept === 'balanced' && s.doc.auto.strength === 100, `노출 ${f3(s.doc.params.light.exposure)} 대비 ${s.doc.params.light.contrast} 섀도 ${s.doc.params.light.shadows} 화이트 ${s.doc.params.light.whites} 블랙 ${s.doc.params.light.blacks} 색온도 ${f3(s.doc.params.wb.temp)} 생동감 ${s.doc.params.presence.vibrance}`)
    const hAuto = s.doc.hl
    await setNum(page.locator('.auto'), '세기', 60)
    s = await L.st(page)
    check('자동 세기 60', s.doc.auto.strength === 60 && s.doc.hl === hAuto + 1, `세기 ${s.doc.auto.strength} 기록 ${hAuto} → ${s.doc.hl}`)
    await page.waitForTimeout(700)
    await shot('02-auto')
    await noOverflow('자동')

    // ── 필터
    await tab('필터')
    await page.locator('.looks-groups .tab', { hasText: /^필름$/ }).click()
    await page.waitForTimeout(500)
    const tile = page.locator('.look-tile', { has: page.locator('.look-star') }).nth(0)
    const lookName = (await tile.locator('.look-name').innerText()).trim()
    await tile.locator('.look-pick').click()
    await page.waitForTimeout(250)
    s = await L.st(page)
    const lookId = s.doc.params.look.id
    check(`필터 「${lookName}」 걸림`, !!lookId && s.doc.params.look.strength === 100, String(lookId))
    await setNum(page.locator('.looks'), '세기', 70)
    s = await L.st(page)
    check('필터 세기 70', s.doc.params.look.strength === 70)
    const star = page.locator('.look-tile[data-on] .look-star').first()
    await star.click()
    await page.locator('.looks-groups .tab', { hasText: /^즐겨찾기$/ }).click()
    await page.waitForTimeout(300)
    const favShown = await page.locator('.look-tile .look-name').allInnerTexts()
    const favStored = await ed(() => localStorage.getItem('hyeonsangsil.looks'))
    check('즐겨찾기에 들어감', favShown.map((x) => x.trim()).includes(lookName) && (favStored || '').includes(lookId), favShown.join(' / '))
    await shot('03-looks')
    await noOverflow('필터')

    // ── 조정
    await tab('조정')
    const body = page.locator('.panel-body')
    await setNum(await openSection('화이트밸런스'), '색온도', 8)
    await setNum(await openSection('빛'), '노출', 0.3)
    await setNum(await openSection('색'), '생동감', 15)
    await setNum(await openSection('질감'), '명료도', 12)
    const detail = await openSection('세부')
    const sharpen0 = base.detail.sharpen
    await setNum(detail, '양', 80)
    s = await L.st(page)
    check('세부 선명 80', s.doc.params.detail.sharpen === 80)
    if (!narrow) {
      await detail.locator('.slider-range').first().dblclick()
      await page.waitForTimeout(200)
      s = await L.st(page)
      check('슬라이더 더블클릭 = 그 사진의 처음 값', s.doc.params.detail.sharpen === sharpen0, `${s.doc.params.detail.sharpen} (처음 ${sharpen0})`)
      await setNum(detail, '양', Math.max(40, sharpen0))
    }
    const fx = await openSection('효과')
    await setNum(fx, '양', 25)
    s = await L.st(page)
    check('구역마다 슬라이더 하나씩', Math.abs(s.doc.params.wb.temp - 8) < 0.01 && Math.abs(s.doc.params.light.exposure - 0.3) < 0.001 && s.doc.params.presence.vibrance === 15 && s.doc.params.presence.clarity === 12 && s.doc.params.effects.grain === 25, `색온도 ${s.doc.params.wb.temp} 노출 ${s.doc.params.light.exposure} 생동감 ${s.doc.params.presence.vibrance} 명료도 ${s.doc.params.presence.clarity} 그레인 ${s.doc.params.effects.grain}`)

    // 곡선 점
    const curve = await openSection('곡선')
    const plot = curve.locator('.curve-plot')
    await plot.scrollIntoViewIfNeeded()
    const pb = await plot.boundingBox()
    if (narrow) await page.touchscreen.tap(pb.x + pb.width * 0.3, pb.y + pb.height * 0.62)
    else await page.mouse.click(pb.x + pb.width * 0.3, pb.y + pb.height * 0.62)
    await page.waitForTimeout(250)
    s = await L.st(page)
    const pts = s.doc.params.curve.rgb
    check('곡선 점 더하기', pts.length === 3 && Math.abs(pts[1][0] - 0.3) < 0.03 && Math.abs(pts[1][1] - 0.38) < 0.04, JSON.stringify(pts.map((p) => [Number(p[0].toFixed(2)), Number(p[1].toFixed(2))])))
    await shot('04-adjust-curve')

    // 색상별
    const hsl = await openSection('색상별')
    await hsl.locator('.tab', { hasText: /^채도$/ }).click()
    await setNum(hsl, '파랑', 20)
    s = await L.st(page)
    check('색상별 파랑 채도 20', s.doc.params.hsl.sat[5] === 20, JSON.stringify(s.doc.params.hsl.sat))

    // 색 바퀴
    const grading = await openSection('색 보정')
    const wheel = grading.locator('.wheel').first()
    await wheel.scrollIntoViewIfNeeded()
    const wb = await wheel.boundingBox()
    if (narrow) {
      // 터치는 움직인 만큼
      const cdp = await page.context().newCDPSession(page)
      const x0 = wb.x + wb.width / 2
      const y0 = wb.y + wb.height / 2
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] })
      for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + i * 3, y: y0 - i * 2 }] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    } else {
      await page.mouse.click(wb.x + wb.width * 0.72, wb.y + wb.height * 0.4)
    }
    await page.waitForTimeout(250)
    s = await L.st(page)
    check('색 바퀴(그림자) 움직임', s.doc.params.grading.shadows.s > 0, JSON.stringify(s.doc.params.grading.shadows))
    await shot('05-adjust-grading')

    // 흑백 켰다 끄기
    const mono = await openSection('흑백')
    const monoBtn = mono.locator('.btn').first()
    await monoBtn.click()
    await page.waitForTimeout(400)
    s = await L.st(page)
    check('흑백 켜짐', s.doc.params.mono.on === true)
    await shot('06-adjust-mono')
    await monoBtn.click()
    s = await L.st(page)
    check('흑백 꺼짐', s.doc.params.mono.on === false)
    await body.evaluate((e) => (e.scrollTop = 0))
    await noOverflow('조정')

    // ── 자르기
    await tab('자르기')
    s = await L.st(page)
    check('자르기 탭 → 도구 crop', s.tool === 'crop')
    await page.locator('.crop-ratios .choice', { hasText: /^4:5$/ }).click()
    await page.waitForTimeout(250)
    const cropSize = async () => {
      const m = (await page.locator('.crop-size-value').innerText()).match(/(\d+)\D+(\d+)/)
      return { width: Number(m[1]), height: Number(m[2]) }
    }
    let cs = await cropSize()
    check('비율 4:5', Math.abs(cs.width / cs.height - 0.8) < 0.01, `${cs.width}×${cs.height}`)
    await setNum(page.locator('.crop-panel'), '기울임', 3)
    s = await L.st(page)
    cs = await cropSize()
    check('기울임 3°', Math.abs(s.doc.params.geometry.straighten - 3) < 0.01 && Math.abs(cs.width / cs.height - 0.8) < 0.01, `${cs.width}×${cs.height}`)
    await shot('07-crop')
    await page.locator('.crop-tools .icon-btn[aria-label="오른쪽으로 90도"]').click()
    await page.waitForTimeout(300)
    s = await L.st(page)
    cs = await cropSize()
    check('오른쪽으로 90도', s.doc.params.geometry.rotate90 === 1 && Math.abs(cs.width / cs.height - 1.25) < 0.02, `${cs.width}×${cs.height}`)
    await page.locator('.crop-tools .icon-btn[aria-label="왼쪽으로 90도"]').click()
    await page.waitForTimeout(300)
    await noOverflow('자르기')
    await page.locator('.crop-actions .btn', { hasText: /^적용$/ }).click()
    await page.waitForTimeout(500)
    s = await L.st(page)
    const outCrop = s.out
    check('자르기 적용 → 도구 끝', s.tool === 'none' && s.doc.params.geometry.rotate90 === 0 && Math.abs(outCrop.width / outCrop.height - 0.8) < 0.01, `${outCrop.width}×${outCrop.height} 탭 ${s.tab}`)
    await shot('08-crop-applied')

    // ── 부분
    await tab('부분')
    await page.locator('.mask-add .btn', { hasText: /^원형$/ }).click()
    await page.waitForTimeout(300)
    s = await L.st(page)
    check('원형 부분 보정 하나', s.doc.params.masks.length === 1 && s.doc.params.masks[0].type === 'radial')
    await setNum(page.locator('.mask-panel'), '노출', -0.6)
    const eye = page.locator('.mask-add .icon-btn[aria-label="범위 보기"]')
    await eye.click()
    await page.waitForTimeout(400)
    s = await L.st(page)
    check('범위 보기 켜짐', !!s.flags.maskOverlay && Math.abs(s.doc.params.masks[0].adj.exposure + 0.6) < 0.001, String(s.flags.maskOverlay))
    await shot('09-mask')
    await eye.click()
    await noOverflow('부분')

    // ── 스포이드
    await tab('조정')
    await body.evaluate((e) => (e.scrollTop = 0))
    const wb0 = (await L.st(page)).doc.params.wb
    await page.locator('.section .icon-btn[aria-label="흰색 고르기"]').click()
    await page.waitForTimeout(250)
    s = await L.st(page)
    check('스포이드 도구 켜짐', s.tool === 'wbpick')
    const vb = await page.locator('.viewport-canvas').boundingBox()
    const px = vb.x + vb.width * 0.5
    const py = vb.y + vb.height * (which === 'scene' ? 0.3 : 0.5)
    if (narrow) await page.touchscreen.tap(px, py)
    else {
      await page.mouse.move(px, py)
      await page.waitForTimeout(200)
      await shot('10-wbpick')
      await page.mouse.click(px, py)
    }
    await page.waitForTimeout(400)
    s = await L.st(page)
    check('스포이드로 화이트밸런스 바뀜 · 도구 끝', s.tool === 'none' && (Math.abs(s.doc.params.wb.temp - wb0.temp) > 0.5 || Math.abs(s.doc.params.wb.tint - wb0.tint) > 0.5), `색온도 ${f3(wb0.temp)} → ${f3(s.doc.params.wb.temp)}, 색조 ${f3(wb0.tint)} → ${f3(s.doc.params.wb.tint)}`)

    // ── 실행 취소 / 다시
    const before = s.doc
    await page.locator('.topbar .icon-btn[aria-label="실행 취소"]').click()
    await page.locator('.topbar .icon-btn[aria-label="실행 취소"]').click()
    await page.waitForTimeout(200)
    s = await L.st(page)
    check('실행 취소 두 번', s.doc.hi === before.hi - 2 && Math.abs(s.doc.params.wb.temp - wb0.temp) < 0.01, `${before.hi} → ${s.doc.hi}`)
    await page.locator('.topbar .icon-btn[aria-label="다시 실행"]').click()
    await page.locator('.topbar .icon-btn[aria-label="다시 실행"]').click()
    await page.waitForTimeout(200)
    s = await L.st(page)
    check('다시 실행 두 번', s.doc.hi === before.hi && JSON.stringify(s.doc.params) === JSON.stringify(before.params))

    // ── 전후 · 나눠 보기
    await page.locator('.topbar .icon-btn[aria-label="보정 전 보기"]').click()
    await page.waitForTimeout(400)
    s = await L.st(page)
    check('보정 전 보기', s.flags.before === true)
    await shot('11-before')
    await page.locator('.topbar .icon-btn[aria-label="보정 전 보기"]').click()
    await bar('전후 나눠 보기')
    await page.waitForTimeout(400)
    s = await L.st(page)
    check('전후 나눠 보기', s.flags.split !== null && s.flags.split !== false && s.flags.before === false, JSON.stringify(s.flags))
    await shot('12-split')
    await noOverflow('나눠 보기')
    await bar('전후 나눠 보기')

    // ── 내보내기
    const stem = path.basename(L.FILES[which]).replace(/\.[^.]+$/, '')
    const exportOnce = async (name) => {
      const sizeText = (await page.locator('.xp-info dd, .xp-facts dd').first().innerText().catch(() => '')).trim()
      const [download] = await Promise.all([page.waitForEvent('download', { timeout: 300000 }), page.locator('.dialog-foot .btn[data-variant="primary"]').click()])
      const file = path.join(DL, `${tag}-${name}-${download.suggestedFilename()}`)
      await download.saveAs(file)
      await page.waitForTimeout(300)
      return { file, suggested: download.suggestedFilename(), sizeText, ...info(file) }
    }
    const backToSettings = async () => {
      const back = page.locator('.dialog-foot .btn', { hasText: '설정으로 돌아가기' })
      if (await back.count()) await back.click()
      else if ((await page.locator('dialog[open] .xp').count()) === 0) await page.locator('.topbar-export').click()
      await page.waitForSelector('dialog[open] .xp')
      await page.waitForTimeout(300)
    }
    const srcExif = info(L.FILES.scene).exifBytes
    await page.locator('.topbar-export').click()
    await page.waitForSelector('dialog[open] .xp')
    const dlg = page.locator('dialog[open]')
    const pill = (group, label) => dlg.locator(`.tabs[aria-label="${group}"] .tab`, { hasText: new RegExp(`^${label}$`) }).click()

    // ① JPEG 90 · 고정 1080×1350 채우기
    await pill('파일 형식', 'JPEG')
    await setNum(dlg, '품질', 90)
    await pill('크기 정하는 법', '고정 화소')
    await dlg.locator('input[aria-label="가로 화소"]').fill('1080')
    await dlg.locator('input[aria-label="세로 화소"]').fill('1350')
    await dlg.locator('input[aria-label="세로 화소"]').press('Enter')
    await pill('비율이 다를 때', '채우기')
    const big = dlg.locator('.xf-check', { hasText: '원본보다 크게도 만들기' }).locator('input')
    if (which === 'scene' && !(await big.isChecked())) await big.check()
    await page.waitForTimeout(1500)
    await shot('13-export')
    await noOverflow('내보내기 창')
    const a = await exportOnce('a')
    check('① JPEG 90 · 고정 1080×1350 채우기', a.format === 'JPEG' && a.width === 1080 && a.height === 1350, `${a.suggested} ${a.format} ${a.width}×${a.height} EXIF ${a.exifBytes}바이트 ${JSON.stringify(a.exif)} ${JSON.stringify(a.sub)}`)
    if (which === 'scene' && srcExif === 0) check('① EXIF: 원본에 촬영 정보가 없어 넣지 않음', a.exifBytes === 0)
    else check('① EXIF: 방향 1 · 화소 크기 맞음', a.exifBytes > 0 && (a.exif.Orientation ?? 1) === 1 && (a.sub.PixelXDimension ?? 1080) === 1080, which === 'nef' ? `ISO ${a.sub.ISO} ${a.exif.Model}` : '')
    if (which === 'nef') check('① EXIF 촬영 정보(RAW 에서 새로 씀)', !!a.exif.Model && !!a.sub.ISO && !!a.sub.FNumber, JSON.stringify(a.sub))
    await backToSettings()

    // ② PNG · 비율 50%
    if (which === 'scene' && (await big.count()) > 0 && (await big.isChecked())) await big.uncheck()
    await pill('파일 형식', 'PNG')
    await pill('크기 정하는 법', '비율')
    await setNum(dlg, '비율', 50)
    await page.waitForTimeout(600)
    const b = await exportOnce('b')
    const wantB = { w: Math.round(outCrop.width * 0.5), h: Math.round(outCrop.height * 0.5) }
    check('② PNG · 비율 50%', b.format === 'PNG' && Math.abs(b.width - wantB.w) <= 1 && Math.abs(b.height - wantB.h) <= 1, `${b.suggested} ${b.format} ${b.width}×${b.height} (기대 ${wantB.w}×${wantB.h})`)
    await backToSettings()

    // ③ WebP · 긴 변 1920
    await pill('파일 형식', 'WebP')
    await pill('크기 정하는 법', '절댓값')
    await pill('맞출 변', '긴 변')
    await dlg.locator('input[aria-label="화소"]').fill('1920')
    await dlg.locator('input[aria-label="화소"]').press('Enter')
    await page.waitForTimeout(600)
    const c = await exportOnce('c')
    const longOut = Math.max(outCrop.width, outCrop.height)
    const wantLong = Math.min(1920, longOut)
    check('③ WebP · 긴 변 1920', c.format === 'WEBP' && Math.max(c.width, c.height) === wantLong && Math.abs(c.width / c.height - 0.8) < 0.01, `${c.suggested} ${c.format} ${c.width}×${c.height} (원본 긴 변 ${longOut}${longOut < 1920 ? ' — 확대 막음' : ''})`)
    await backToSettings()

    // 자주 쓰는 값 저장 · 지우기
    const favNames = async () => (await dlg.locator('.xp-fav-pick').allInnerTexts()).map((x) => x.trim())
    await dlg.locator('.xp-favs .btn', { hasText: '지금 설정 저장' }).click()
    await dlg.locator('.xp-fav-new input').fill('통합 1920 WebP')
    await dlg.locator('.xp-fav-new .btn', { hasText: /^저장$/ }).click()
    await page.waitForTimeout(200)
    check('자주 쓰는 값 저장', (await favNames()).includes('통합 1920 WebP'), (await favNames()).join(' / '))
    await shot('14-export-fav')
    await dlg.locator('.xp-fav-del[aria-label="통합 1920 WebP 지우기"]').click()
    await page.waitForTimeout(200)
    check('자주 쓰는 값 지우기', !(await favNames()).includes('통합 1920 WebP'), (await favNames()).join(' / '))
    await dlg.locator('.dialog-head .icon-btn[aria-label="닫기"]').click()
    await page.waitForTimeout(300)
    check('파일 이름 = 원본 이름 + 확장자', a.suggested.startsWith(stem) && c.suggested.endsWith('.webp'), `${a.suggested} · ${b.suggested} · ${c.suggested}`)

    // ── 새로 고침 뒤
    const kept = (await L.st(page)).doc.params
    await page.waitForTimeout(1200)
    await page.reload()
    await page.waitForSelector('.empty, .viewport', { timeout: 60000 })
    await page.waitForTimeout(600)
    if ((await ed(() => window.__editor.getState().docs.length)) === 0) await L.openFiles(page, [L.FILES[which]])
    else await L.waitReady(page)
    s = await L.st(page)
    const same = JSON.stringify(s.doc.params) === JSON.stringify(kept)
    check('새로 고친 뒤 같은 파일 → 편집값 그대로', same, same ? `필터 ${s.doc.params.look.id} · 자르기 ${s.out.width}×${s.out.height}` : '다름')
    await shot('15-reopened')
    await page.locator('.topbar-export').click()
    await page.waitForSelector('dialog[open] .xp')
    const fmt = (await page.locator('dialog[open] .tabs[aria-label="파일 형식"] .tab[aria-selected="true"]').innerText()).trim()
    const how = (await page.locator('dialog[open] .tabs[aria-label="크기 정하는 법"] .tab[aria-selected="true"]').innerText()).trim()
    const pxv = await page.locator('dialog[open] input[aria-label="화소"]').inputValue()
    check('이전 내보내기 값이 남음', fmt === 'WebP' && how === '절댓값' && pxv.replace(/[^0-9]/g, '') === '1920', `${fmt} · ${how} · ${pxv}`)
    await page.locator('dialog[open] .dialog-head .icon-btn[aria-label="닫기"]').click()
  } catch (err) {
    check('흐름 도중 멈춤', false, String(err && err.stack ? err.stack : err).slice(0, 900))
    await shot('99-stopped').catch(() => {})
  }
  const ok = L.summary(errors, outside)
  await browser.close()
  process.exit(ok ? 0 : 1)
})()
