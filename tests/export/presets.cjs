// 프리셋 · 편집값 파일 확인(Playwright): 저장 · 적용 · 이름 바꾸기 · 지우기 · 파일로 주고받기 · 설정 옮기기
//   npx vite --config tests/export/vite.config.ts &
//   node tests/export/presets.cjs
const path = require('node:path')
const fs = require('node:fs')
const { chromium } = require('playwright')

const URL = process.env.EXPORT_URL || 'http://localhost:5197/'
const ROOT = path.join(__dirname, '..', '..')
const OUT = path.join(ROOT, 'tests', 'out', 'export')
const FILES = path.join(OUT, 'presets')
const SCENE = path.join(ROOT, 'tests', 'assets', 'scene.jpg')
const EXIF_JPG = path.join(ROOT, 'tests', 'decode', 'assets', 'exif.jpg')
const DNG = path.join(ROOT, 'tests', 'decode', 'assets', 'scene.dng')

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}

async function waitReady(page, name) {
  await page.waitForFunction(
    (name) => {
      const s = window.__editor.getState()
      const d = s.current()
      return d && (!name || d.name === name) && s.shownId === s.currentId && d.status === 'ready' && d.stats
    },
    name ?? null,
    { timeout: 120000 },
  )
  await page.waitForTimeout(150)
}

const st = (page, fn, arg) => page.evaluate(fn, arg)
const cur = (page) => st(page, () => JSON.parse(JSON.stringify(window.__editor.getState().current().params)))
const byName = (page, name) => st(page, (name) => JSON.parse(JSON.stringify(window.__editor.getState().docs.find((d) => d.name === name).params)), name)
const openDialog = async (page) => {
  await page.locator('.topbar-tools .icon-btn[aria-label="내 프리셋"]').click()
  await page.waitForSelector('.pz')
}
const closed = (page) => page.waitForSelector('.pz', { state: 'detached', timeout: 10000 })
const toast = (page) => page.locator('.toast').last().innerText().then((x) => x.replace(/\n/g, ' '))
// 창이 떠 있는 동안의 알림은 창 안에 나온다
const notice = (page) => page.locator('.xf-notice').innerText().then((x) => x.replace(/\n/g, ' '))

async function run() {
  fs.rmSync(FILES, { recursive: true, force: true })
  fs.mkdirSync(FILES, { recursive: true })
  const browser = await chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } })
  const warm = await browser.newPage()
  await warm.goto(URL)
  await warm.waitForFunction(() => window.__editor, null, { timeout: 60000 })
  await warm.waitForTimeout(2500)
  await warm.close()
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true })
  const page = await ctx.newPage()
  const errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push('PAGEERR ' + String(e)))
  await page.goto(URL)
  await page.waitForSelector('.empty')
  await page.evaluate(() => {
    indexedDB.deleteDatabase('hyeonsangsil')
    localStorage.clear()
  })
  await page.reload()
  await page.waitForSelector('.empty')
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.empty .btn').first().click()])
  await chooser.setFiles([SCENE, EXIF_JPG, DNG])
  await waitReady(page, 'scene.jpg')

  // 편집: 노출 · 필터 · 자르기 · 부분 보정
  await st(page, () => {
    const s = window.__editor.getState()
    s.setValue('light.exposure', 0.8)
    s.setValue('presence.vibrance', 35)
    s.setValue('effects.grain', 20, { commit: true })
    s.setLook(window.__editor.getState().current() && 'none-such', 100, { commit: false })
    s.setValue('look', { id: null, strength: 100 })
    s.setValue('geometry.crop', { x: 0.1, y: 0.1, w: 0.6, h: 0.6 }, { commit: true })
    s.addMask('radial')
    s.setTab('auto')
  })
  const edited = await cur(page)

  // ───────── 저장(자르기 · 부분 보정 빼고 / 넣고) ─────────
  await openDialog(page)
  await page.locator('.pz-new input').fill('따뜻한 저녁')
  await page.locator('.pz-new .btn').click()
  await page.locator('.xf-check', { hasText: '자르기' }).click()
  await page.locator('.xf-check', { hasText: '부분 보정' }).click()
  await page.locator('.pz-new input').fill('자르기까지')
  await page.locator('.pz-new input').press('Enter')
  let list = await st(page, () => window.__editor.getState().presets.map((p) => ({ name: p.name, scope: p.scope })))
  check('저장: 범위를 골라 두 개', list.length === 2 && !list[0].scope.geometry && !list[0].scope.masks && list[1].scope.geometry && list[1].scope.masks, JSON.stringify(list))
  const rows = await page.locator('.pz-item').count()
  const drawn = await page.locator('.pz-thumb canvas:not([hidden])').count()
  const meta = await page.locator('.pz-meta').allInnerTexts()
  check('목록: 미리보기 그림 · 범위 글', rows === 2 && drawn === 2 && meta[0] === '색 · 톤' && meta[1] === '색 · 톤 · 자르기 · 부분 보정', `그림 ${drawn}/${rows} · ${meta.join(' | ')}`)
  await page.screenshot({ path: path.join(OUT, 'presets-1400.png') })

  // ───────── 이름 바꾸기 ─────────
  await page.locator('.pz-item').first().locator('[aria-haspopup="menu"]').click()
  await page.locator('.menu:popover-open .menu-item', { hasText: '이름 바꾸기' }).click()
  await page.locator('.pz-rename input').fill('노을빛')
  await page.locator('.pz-rename .btn', { hasText: '바꾸기' }).click()
  list = await st(page, () => window.__editor.getState().presets.map((p) => p.name))
  check('이름 바꾸기', list.join() === '노을빛,자르기까지', list.join())

  // ───────── 다른 사진에 적용 ─────────
  await page.keyboard.press('Escape')
  await closed(page)
  await st(page, () => {
    const s = window.__editor.getState()
    s.selectDoc(s.docs.find((d) => d.name === 'exif.jpg').id)
  })
  await waitReady(page, 'exif.jpg')
  await openDialog(page)
  await page.locator('.pz-pick[aria-label="노을빛 넣기"]').click()
  await closed(page)
  let p = await cur(page)
  check('적용(색 · 톤만): 자르기 · 부분 보정은 그대로', p.light.exposure === 0.8 && p.presence.vibrance === 35 && p.effects.grain === 20 && p.geometry.crop.w === 1 && p.masks.length === 0, `노출 ${p.light.exposure} 자르기 w ${p.geometry.crop.w} 부분 ${p.masks.length} · 알림 "${await toast(page)}"`)
  await page.locator('.toast .btn, .toast button', { hasText: '되돌리기' }).first().click()
  p = await cur(page)
  check('적용 되돌리기', p.light.exposure === 0, `노출 ${p.light.exposure}`)
  await openDialog(page)
  await page.locator('.pz-pick[aria-label="자르기까지 넣기"]').click()
  await closed(page)
  p = await cur(page)
  check('적용(자르기 · 부분 보정 포함)', p.light.exposure === 0.8 && Math.abs(p.geometry.crop.w - 0.6) < 1e-9 && p.masks.length === 1, `자르기 w ${p.geometry.crop.w} 부분 ${p.masks.length}`)

  // ───────── 여러 장에 한꺼번에 ─────────
  await st(page, () => window.__editor.getState().undo())
  await openDialog(page)
  await page.locator('.pz-item').first().locator('[aria-haspopup="menu"]').click()
  const many = page.locator('.menu:popover-open .menu-item', { hasText: '다른 사진 2장에 넣기' })
  check('메뉴: 다른 사진들에도 넣기', (await many.count()) === 1, await page.locator('.menu:popover-open').innerText().then((x) => x.replace(/\n/g, ' | ')))
  await many.click()
  await closed(page)
  const a = await byName(page, 'scene.jpg')
  const b = await byName(page, 'exif.jpg')
  const c = await byName(page, 'scene.dng')
  check('프리셋을 이 사진 + 다른 사진들에', [a, b, c].every((x) => x.light.exposure === 0.8 && x.presence.vibrance === 35) && Math.abs(a.geometry.crop.w - 0.6) < 1e-9 && b.geometry.crop.w === 1 && c.masks.length === 0, `노출 ${[a, b, c].map((x) => x.light.exposure).join('/')} · 자르기 w ${[a, b, c].map((x) => x.geometry.crop.w).join('/')} · 알림 "${await toast(page)}"`)

  // ───────── 설정 복사 → 붙여넣기 · 다른 사진에 넣기 ─────────
  await st(page, () => {
    const s = window.__editor.getState()
    s.setValue('light.contrast', 42, { commit: true })
  })
  await openDialog(page)
  await page.locator('.pz-actions .btn', { hasText: '설정 복사' }).click()
  await closed(page)
  await st(page, () => {
    const s = window.__editor.getState()
    s.selectDoc(s.docs.find((d) => d.name === 'scene.dng').id)
  })
  await waitReady(page, 'scene.dng')
  await openDialog(page)
  await page.locator('.pz-actions .btn', { hasText: '붙여넣기' }).click()
  await closed(page)
  p = await cur(page)
  check('설정 복사 → 다른 사진에 붙여넣기', p.light.contrast === 42, `대비 ${p.light.contrast}`)
  await st(page, () => {
    const s = window.__editor.getState()
    s.setValue('light.shadows', 33, { commit: true })
    s.toggleSelect(s.docs.find((d) => d.name === 'scene.jpg').id)
  })
  await openDialog(page)
  const sync = page.locator('.pz-actions .btn', { hasText: '고른 1장에 넣기' })
  check('고른 사진이 있으면 그 사진들만', (await sync.count()) === 1)
  await sync.click()
  await closed(page)
  const s1 = await byName(page, 'scene.jpg')
  const s2 = await byName(page, 'exif.jpg')
  check('고른 사진에만 넣기(syncTo)', s1.light.shadows === 33 && s2.light.shadows === 0 && Math.abs(s1.geometry.crop.w - 0.6) < 1e-9, `scene ${s1.light.shadows} · exif ${s2.light.shadows}`)
  await st(page, () => window.__editor.getState().clearSelection())

  // ───────── 프리셋 파일로 저장 → 지우기 → 불러오기 ─────────
  await openDialog(page)
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('.pz-actions .btn', { hasText: '파일로 저장' }).first().click()])
  const presetPath = path.join(FILES, dl.suggestedFilename())
  await dl.saveAs(presetPath)
  const json = JSON.parse(fs.readFileSync(presetPath, 'utf8'))
  check('프리셋 파일', dl.suggestedFilename() === 'hyeonsangsil-presets.json' && json.app === 'hyeonsangsil' && json.kind === 'presets' && json.presets.length === 2 && json.presets[0].name === '노을빛' && json.presets[0].params.light.exposure === 0.8, `${dl.suggestedFilename()} · ${json.presets.map((x) => x.name).join(', ')}`)
  for (let i = 0; i < 2; i++) {
    await page.locator('.pz-item').first().locator('[aria-haspopup="menu"]').click()
    await page.locator('.menu:popover-open .menu-item', { hasText: '지우기' }).click()
  }
  check('지우기', (await st(page, () => window.__editor.getState().presets.length)) === 0 && (await page.locator('.pz-item').count()) === 0)
  const delText = await notice(page)
  await page.locator('.xf-notice .btn', { hasText: '되돌리기' }).click()
  await page.waitForFunction(() => window.__editor.getState().presets.length === 1)
  check('지우기 알림은 창 안에', /프리셋을 지웠어요/.test(delText), delText)
  check('지우기 되돌리기', (await st(page, () => window.__editor.getState().presets[0].name)) === '자르기까지')
  {
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.pz-actions .btn', { hasText: '파일에서 불러오기' }).first().click()])
    await fc.setFiles([presetPath])
    await page.waitForFunction(() => window.__editor.getState().presets.length === 3)
    const names = await st(page, () => window.__editor.getState().presets.map((p) => p.name))
    check('프리셋 불러오기: 같은 이름에는 번호', names.join() === '자르기까지,노을빛,자르기까지 2', `${names.join(', ')} · 알림 "${await notice(page)}"`)
  }
  {
    const bad = path.join(FILES, 'bad.json')
    fs.writeFileSync(bad, '{"hello": 1}')
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.pz-actions .btn', { hasText: '파일에서 불러오기' }).first().click()])
    await fc.setFiles([bad])
    await page.waitForFunction(() => /bad\.json/.test(document.querySelector('.xf-notice')?.textContent ?? ''))
    const text = await notice(page)
    await page.screenshot({ path: path.join(OUT, 'presets-notice.png') })
    check('엉뚱한 파일: 까닭 + 다음 할 일', /현상실에서 만든 파일이 아니에요.*골라 주세요/.test(text) && (await st(page, () => window.__editor.getState().presets.length)) === 3, text)
  }

  // ───────── 편집값 파일(사이드카) ─────────
  const before = await cur(page)
  const [side] = await Promise.all([page.waitForEvent('download'), page.locator('.pz-actions .btn', { hasText: '파일로 저장' }).last().click()])
  const sidePath = path.join(FILES, side.suggestedFilename())
  await side.saveAs(sidePath)
  const sj = JSON.parse(fs.readFileSync(sidePath, 'utf8'))
  check('편집값 파일 저장', side.suggestedFilename() === 'scene.edit.json' && sj.kind === 'edit' && sj.file === 'scene.dng' && sj.params.light.shadows === 33 && JSON.stringify(sj.params) === JSON.stringify(before), `${side.suggestedFilename()} · ${fs.statSync(sidePath).size} 바이트`)
  await page.keyboard.press('Escape')
  await closed(page)
  await st(page, () => window.__editor.getState().resetAll())
  const reset = await cur(page)
  await openDialog(page)
  {
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.pz-actions .btn', { hasText: '파일에서 불러오기' }).last().click()])
    await fc.setFiles([sidePath])
    await closed(page)
    const after = await cur(page)
    const hist = await st(page, () => {
      const d = window.__editor.getState().current()
      return { n: d.history.length, i: d.historyIndex, label: d.history[d.historyIndex].label.ko, auto: d.auto.concept }
    })
    check('편집값 파일 불러오기: 그대로 돌아오고 기록 한 칸', reset.light.shadows === 0 && JSON.stringify(after) === JSON.stringify(before) && hist.label === '편집값 불러오기' && hist.i === hist.n - 1, `기록 ${hist.i + 1}/${hist.n} "${hist.label}" · 알림 "${await toast(page)}"`)
    await st(page, () => window.__editor.getState().undo())
    check('불러오기 되돌리기', (await cur(page)).light.shadows === 0)
  }
  await openDialog(page)
  {
    const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.pz-actions .btn', { hasText: '파일에서 불러오기' }).last().click()])
    await fc.setFiles([presetPath])
    await page.waitForFunction(() => /프리셋 묶음/.test(document.querySelector('.xf-notice')?.textContent ?? ''))
    check('편집값 자리에 프리셋 파일: 안내', true, await notice(page))
  }
  await page.keyboard.press('Escape')
  await closed(page)

  // ───────── 새로 고쳐도 프리셋이 남는다 ─────────
  await page.waitForTimeout(400)
  await page.reload()
  await page.waitForFunction(() => window.__editor && window.__editor.getState().presets.length === 3, null, { timeout: 20000 }).catch(() => null)
  const kept = await st(page, () => window.__editor.getState().presets.map((p) => p.name))
  check('새로 고쳐도 남는다(불러온 것 포함)', kept.length === 3, kept.join(', '))

  const real = errors.filter((e) => !/GL Driver Message|GPU stall/.test(e))
  check('콘솔 오류 없음', real.length === 0, real.slice(0, 5).join(' | '))
  await browser.close()
  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length} / ${results.length} 통과`)
  if (failed.length > 0) process.exitCode = 1
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
