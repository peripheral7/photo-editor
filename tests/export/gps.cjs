// 위치 정보 빼기 확인(Playwright + Pillow): 합성 JPEG(GPS 있음)을 열어 내보낸 파일을 Pillow 로 되읽는다
//   node node_modules/.bin/vite --config tests/export/vite.config.ts &
//   node tests/export/gps.cjs        (시험 파일은 python3 tests/export/make_assets.py 로 만든다)
// 결과: tests/out/export/gps/*(git 제외) + 콘솔 표
const path = require('node:path')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { chromium } = require('playwright')

const URL = process.env.EXPORT_URL || 'http://localhost:5197/'
const ROOT = path.join(__dirname, '..', '..')
const OUT = path.join(ROOT, 'tests', 'out', 'export', 'gps')
const GPS_LE = path.join(__dirname, 'assets', 'gps-le.jpg')
const GPS_BE = path.join(__dirname, 'assets', 'gps-be.jpg')
const PNG = path.join(ROOT, 'tests', 'assets', 'scene.png')
const DNG = path.join(ROOT, 'tests', 'decode', 'assets', 'scene.dng')
const INSPECT = path.join(__dirname, 'inspect.py')
const KEY = 'hyeonsangsil.export'
// 2차까지의 저장 값(위치 칸이 없다)
const OLD = { format: 'jpeg', quality: 90, sizeMode: 'original', percent: 50, absKind: 'long', absPixels: 1920, megapixels: 12, fixedW: 1080, fixedH: 1350, fit: 'cover', padColor: '#ffffff', upscale: false, suffix: '-edit', keepExif: true }
// 위도 37 33 59.4 의 분수 셋 — 파일 어디에도 남으면 안 된다
const latBytes = (le) => {
  const b = Buffer.alloc(24)
  ;[37, 1, 33, 1, 297, 5].forEach((v, i) => (le ? b.writeUInt32LE(v, i * 4) : b.writeUInt32BE(v, i * 4)))
  return b
}

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}
const info = (file) => JSON.parse(execFileSync('python3', [INSPECT, 'info', file], { encoding: 'utf8' }))[0]

async function waitReady(page, name) {
  await page.waitForFunction(
    (name) => {
      const s = window.__editor.getState()
      const d = s.current()
      return d && d.name === name && s.shownId === s.currentId && d.status === 'ready' && d.stats
    },
    name,
    { timeout: 120000 },
  )
  await page.waitForTimeout(150)
}
const selectDoc = async (page, name) => {
  await page.evaluate((name) => {
    const s = window.__editor.getState()
    s.selectDoc(s.docs.find((d) => d.name === name).id)
  }, name)
  await waitReady(page, name)
}
const openDialog = async (page) => {
  await page.locator('.topbar-export').click()
  await page.waitForSelector('.xp')
  await page.waitForFunction(() => /MB|KB/.test(document.querySelectorAll('.xp-facts dd')[2]?.textContent ?? ''), null, { timeout: 60000 })
}
const closeDialog = async (page) => {
  await page.keyboard.press('Escape')
  await page.waitForSelector('.xp', { state: 'detached' })
}
/** 창 안 체크 칸 둘의 상태 */
const checks = (page) =>
  page.evaluate(() => {
    const all = [...document.querySelectorAll('.xp-main .xf-check')].map((l) => ({ text: l.textContent.trim(), checked: l.querySelector('input').checked, disabled: l.querySelector('input').disabled }))
    return { exif: all.find((c) => /EXIF/.test(c.text)), gps: all.find((c) => /위치|location/i.test(c.text)), warn: [...document.querySelectorAll('.xp-main .xf-note[data-kind="warn"]')].map((n) => n.textContent.trim()) }
  })
const gpsBox = (page) => page.locator('.xp-main .xf-check', { hasText: '위치 정보 빼기' }).locator('input')
async function save(page, saveAs) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.locator('.dialog-foot .btn[data-variant="primary"]').click()])
  const file = path.join(OUT, saveAs)
  await download.saveAs(file)
  await page.waitForSelector('.xp', { state: 'detached', timeout: 30000 })
  return file
}

async function run() {
  fs.rmSync(OUT, { recursive: true, force: true })
  fs.mkdirSync(OUT, { recursive: true })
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
  await chooser.setFiles([GPS_LE, GPS_BE, PNG, DNG])
  await waitReady(page, 'gps-le.jpg')

  const src = info(GPS_LE)
  check('시험 파일에 위치가 있다', src.gpsTag && src.gps['2'][0] === 37 && fs.readFileSync(GPS_LE).includes(latBytes(true)), `위도 ${src.gps['2']} 경도 ${src.gps['4']}`)

  // ───────── 처음 값: 켬 ─────────
  for (const [name, le] of [
    ['gps-le.jpg', true],
    ['gps-be.jpg', false],
  ]) {
    await selectDoc(page, name)
    await openDialog(page)
    const c = await checks(page)
    check(`${name}: 「위치 정보 빼기」 처음 값은 켬 · 촬영 정보 칸 살아 있음`, c.gps && c.gps.checked && !c.gps.disabled && c.exif.checked && !c.exif.disabled && c.warn.length === 0, JSON.stringify(c))
    if (le) await page.screenshot({ path: path.join(OUT, 'dialog-default.png') })
    const file = await save(page, `strip-${name}`)
    const f = info(file)
    const raw = fs.readFileSync(file)
    check(
      `${name}: 내보낸 JPEG 에 위치가 없다(Pillow) · 다른 촬영 정보는 남음`,
      f.format === 'JPEG' && !f.gpsTag && Object.keys(f.gps).length === 0 && !raw.includes(latBytes(le)) && !raw.includes(latBytes(!le)) && f.exif.Make === 'Hyeonsang' && f.exif.Model === 'Test Cam G' && f.sub.ISO === 200 && f.sub.DateTimeOriginal === '2026:05:17 14:23:05' && f.exif.Orientation === 1,
      `GPS 칸 ${JSON.stringify(f.gps)} · gpsTag ${f.gpsTag} · EXIF ${f.exifBytes}바이트 · ${JSON.stringify({ ...f.exif, ...f.sub })}`,
    )
  }

  // ───────── 끄면 남는다 + 알림 ─────────
  await selectDoc(page, 'gps-le.jpg')
  await openDialog(page)
  await gpsBox(page).uncheck()
  await page.waitForTimeout(500)
  {
    const c = await checks(page)
    check('끄면 「위치가 파일에 들어가요」 알림', !c.gps.checked && c.warn.length === 1, c.warn.join(' / '))
    await page.screenshot({ path: path.join(OUT, 'dialog-off.png') })
    const f = info(await save(page, 'keep-gps-le.jpg'))
    check('끄고 내보내면 위치가 남는다', f.gpsTag && f.gps['2'][0] === 37 && f.gps['2'][2] === 59.4 && f.gps['4'][0] === 126, `위도 ${f.gps['2']} 경도 ${f.gps['4']}`)
  }

  // ───────── 지난 값 기억 ─────────
  await openDialog(page)
  {
    const c = await checks(page)
    const stored = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).last.stripGps, KEY)
    check('지난 값 기억: 다시 열면 꺼진 채', !c.gps.checked && stored === false, `저장 값 ${stored}`)
    // 자주 쓰는 값에 들어간다
    await page.locator('.xp-favs .btn', { hasText: '지금 설정 저장' }).click()
    await page.locator('.xp-fav-new input').fill('위치 남김')
    await page.locator('.xp-fav-new button[type="submit"]').click()
    await gpsBox(page).check()
    await page.waitForTimeout(500)
    const favs = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).favorites, KEY)
    const mine = favs.find((f) => f.name === '위치 남김')
    check('자주 쓰는 값에 새 칸이 저장된다', mine && mine.settings.stripGps === false, JSON.stringify(mine && mine.settings))
    await page.locator('.xp-fav-pick', { hasText: '위치 남김' }).click()
    await page.waitForTimeout(200)
    check('자주 쓰는 값을 고르면 그 칸도 따라온다', !(await checks(page)).gps.checked)
    await page.locator('.xp-fav-pick', { hasText: '긴 변 1920' }).click()
    await page.waitForTimeout(200)
    check('처음 넣어 둔 값은 위치 칸을 건드리지 않는다', !(await checks(page)).gps.checked)
    await closeDialog(page)
  }

  // ───────── 옛 저장 값(칸 없음) ─────────
  await page.evaluate(([k, last]) => localStorage.setItem(k, JSON.stringify({ last, favorites: [{ id: 'u:old', name: '옛 값', settings: { ...last, quality: 80 } }] })), [KEY, OLD])
  await openDialog(page)
  {
    const c = await checks(page)
    check('옛 저장 값(칸 없음)으로 열면 켬', c.gps.checked && !c.gps.disabled)
    await gpsBox(page).uncheck()
    await page.locator('.xp-fav-pick', { hasText: '옛 값' }).click()
    await page.waitForTimeout(200)
    const q = await page.evaluate(() => document.querySelector('.xp-fav[data-current]')?.textContent ?? '')
    check('옛 자주 쓰는 값: 골라도 위치 칸은 그대로 · 고른 표시', !(await checks(page)).gps.checked && /옛 값/.test(q), q)
    await gpsBox(page).check()
    await page.waitForTimeout(450)
    await closeDialog(page)
  }

  // ───────── EXIF 가 없는 원본 ─────────
  await selectDoc(page, 'scene.png')
  await openDialog(page)
  {
    const c = await checks(page)
    check('EXIF 없는 원본(PNG): 「촬영 정보 넣기」 꺼진 채 잠김 · 위치 칸도 잠김', c.exif && !c.exif.checked && c.exif.disabled && c.gps.disabled, JSON.stringify(c))
    await page.screenshot({ path: path.join(OUT, 'dialog-noexif.png') })
    const keep = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).last.keepExif, KEY)
    const f = info(await save(page, 'noexif.jpg'))
    check('EXIF 없는 원본: 파일에 EXIF 없음 · 저장된 「촬영 정보 넣기」 값은 안 바뀜', f.exifBytes === 0 && keep === true, `EXIF ${f.exifBytes}바이트 · keepExif ${keep}`)
  }

  // ───────── RAW(촬영 정보로 새로 씀) ─────────
  await selectDoc(page, 'scene.dng')
  await openDialog(page)
  {
    const c = await checks(page)
    check('RAW: 촬영 정보 칸 살아 있음', c.exif.checked && !c.exif.disabled && c.gps.checked && !c.gps.disabled, JSON.stringify(c))
    const f = info(await save(page, 'raw.jpg'))
    check('RAW: 새로 쓴 EXIF 에 위치 없음', f.exifBytes > 0 && !f.gpsTag && Object.keys(f.gps).length === 0, `EXIF ${f.exifBytes}바이트 · ${JSON.stringify(f.exif)}`)
  }

  // ───────── 영어 · 좁은 화면 ─────────
  await selectDoc(page, 'gps-le.jpg')
  for (const [w, h] of [
    [1600, 1000],
    [1200, 800],
    [375, 760],
  ]) {
    await page.setViewportSize({ width: w, height: h })
    await page.locator('.topbar-export').click()
    await page.waitForSelector('.xp')
    await page.waitForTimeout(900)
    await page.locator('.xp-main .xf-check', { hasText: '위치 정보 빼기' }).scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(OUT, `dialog-${w}.png`) })
    await closeDialog(page)
  }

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
