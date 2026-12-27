// 3차 통합 — 실사진 흐름: 열기 → 자동 「균형」 → 자동 반듯하게(5 는 기준선) → 그레인 20 · 색 알갱이 → JPEG 긴 변 2048
//   node node_modules/.bin/vite --config tests/integrate3/vite.config.ts
//   node tests/integrate3/real.cjs [0-MCG_4583 1 2 …]
// 결과는 tests/out/integrate3/(git 제외). 사진은 사용자 것이라 밖으로 안 나간다
const path = require('node:path')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
process.env.TOOLS_URL = process.env.INT3_URL || 'http://localhost:5313/'
const T = require('../tools/lib.cjs')
const OUT = path.join(T.ROOT, 'tests', 'out', 'integrate3')
const SET = path.join(T.ASSETS, 'big', 'set')
const names = process.argv.slice(2).length ? process.argv.slice(2) : ['0-MCG_4583', '1', '2', '3', '4', '5', '6']
// 도로 사진 기준선 — 계약서 8-5, 미리보기 1339×2005 화소
const ROAD = { W: 1339, H: 2005, v: [[50, 250, 98, 505], [25, 465, 62, 615], [95, 665, 130, 845]], h: [[665, 1100, 1240, 1045], [680, 1250, 1250, 1180]] }
const info = (file) => JSON.parse(execFileSync('python3', [path.join(T.ROOT, 'tests', 'export', 'inspect.py'), 'info', file], { encoding: 'utf8' }))[0]
const FULL = process.env.FULL === '1'
const r2 = (v) => Math.round(v * 100) / 100

;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const rows = []
  for (const name of names) {
    T.FILES[name] = path.join(SET, `${name}.NEF`)
    const t0 = Date.now()
    const { browser, page, errors } = await T.start(1600, name)
    const row = { name, openMs: Date.now() - t0 }
    try {
      const doc = () => page.evaluate(() => { const d = window.__editor.getState().current(); return { p: d.params, auto: d.auto, w: d.width, h: d.height, toasts: window.__editor.getState().toasts.map((x) => x.text) } })
      // 자동: 체크 한 번 = 균형
      await page.locator('#panel-tab-auto').click()
      await page.locator('.auto-toggle input').check()
      await page.waitForTimeout(400)
      let d = await doc()
      const l = d.p.light
      row.concept = d.auto.concept
      row.auto = `노출 ${r2(l.exposure)} · 대비 ${r2(l.contrast)} · 하이 ${r2(l.highlights)} · 섀도 ${r2(l.shadows)} · 화이트 ${r2(l.whites)} · 블랙 ${r2(l.blacks)}`
      // 자동 반듯하게
      await page.locator('#panel-tab-crop').click()
      await page.waitForTimeout(300)
      await page.locator('.crop-panel .btn', { hasText: '자동 반듯하게' }).click()
      await page.waitForTimeout(600)
      d = await doc()
      const failed = d.toasts.some((x) => x.includes('선을 찾지 못했어요'))
      row.upright = failed ? '실패' : d.toasts.some((x) => x.includes('이미 반듯')) ? '됨(이미 반듯)' : '됨'
      if (failed && name === '5') {
        await page.locator('.crop-panel .btn', { hasText: '기준선으로 맞추기' }).click()
        await page.waitForTimeout(200)
        const lines = [...ROAD.v, ...ROAD.h].map((q) => ({ x0: q[0] / ROAD.W, y0: q[1] / ROAD.H, x1: q[2] / ROAD.W, y1: q[3] / ROAD.H }))
        for (const q of lines) {
          const [a, b] = await T.orientedToPage(page, [{ x: q.x0, y: q.y0 }, { x: q.x1, y: q.y1 }])
          await T.drag(page, a, b, { steps: 6 })
          await page.waitForTimeout(150)
        }
        row.upright = '실패 → 기준선 5개 35%'
      }
      await page.screenshot({ path: path.join(OUT, `${name}-crop.png`) })
      await page.locator('.crop-panel .btn', { hasText: /^적용$/ }).click()
      await page.waitForTimeout(300)
      d = await doc()
      const g = d.p.geometry
      row.geo = `기울임 ${r2(g.straighten)} · 수직 ${r2(g.vertical)} · 수평 ${r2(g.horizontal)}`
      row.inside = await page.evaluate(() => { const d = window.__editor.getState().current(); const g = d.params.geometry; const o = window.__geo.orientedSize(g, d.width, d.height); return window.__geo.cropInside(g.crop, o.width, o.height, g, 1e-6) })
      // 그레인 20 · 색 알갱이
      await page.evaluate(() => { const s = window.__editor.getState(); s.setValue('effects.grain', 20); s.setValue('effects.grainColor', true, { commit: true }) })
      await page.locator('#panel-tab-adjust').click()
      await page.waitForTimeout(600)
      await page.screenshot({ path: path.join(OUT, `${name}-done.png`) })
      // 내보내기
      const tx = Date.now()
      await page.locator('.topbar-export').click()
      await page.waitForSelector('dialog[open] .xp')
      const dlg = page.locator('dialog[open]')
      const pill = (group, label) => dlg.locator(`.tabs[aria-label="${group}"] .tab`, { hasText: new RegExp(`^${label}$`) }).click()
      await pill('파일 형식', 'JPEG')
      if (FULL) await pill('크기 정하는 법', '원본')
      else {
        await pill('크기 정하는 법', '절댓값')
        await pill('맞출 변', '긴 변')
        await dlg.locator('input[aria-label="화소"]').fill('2048')
        await dlg.locator('input[aria-label="화소"]').press('Enter')
      }
      await page.waitForTimeout(500)
      row.gpsBox = await dlg.locator('.xf-check', { hasText: '위치 정보 빼기' }).locator('input').isChecked()
      const [download] = await Promise.all([page.waitForEvent('download', { timeout: 300000 }), dlg.locator('.dialog-foot .btn[data-variant="primary"]').click()])
      const file = path.join(OUT, `${name}${FULL ? '-full' : ''}.jpg`)
      await download.saveAs(file)
      row.exportMs = Date.now() - tx
      const i = info(file)
      row.size = `${i.width}×${i.height}`
      row.gps = i.gpsTag || Object.keys(i.gps).length > 0 ? '있음' : '없음'
      row.exif = `${i.exif.Model ?? '-'} ISO ${i.sub.ISO ?? '-'}`
      row.mean = i.mean
      row.transparentCorner = [i.corner, i.cornerBR]
    } catch (e) {
      row.error = String(e).slice(0, 300)
      await page.screenshot({ path: path.join(OUT, `${name}-error.png`) }).catch(() => {})
    }
    row.errors = errors.length
    if (errors.length) row.errText = errors.slice(0, 3).map((x) => x.slice(0, 200))
    row.totalMs = Date.now() - t0
    rows.push(row)
    console.log(JSON.stringify(row))
    await browser.close()
  }
  if (!FULL) fs.writeFileSync(path.join(OUT, 'real.json'), JSON.stringify(rows, null, 1))
})()
