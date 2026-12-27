// 내보내기 확인(Playwright · 헤드리스 Chromium + Pillow): 진짜로 내려받은 파일의 크기 · 형식 · EXIF · 화소를 본다
//   npx vite --config tests/export/vite.config.ts &
//   node tests/export/run.cjs            (주소를 바꾸려면 EXPORT_URL=…, 큰 사진 빼려면 EXPORT_SKIP_BIG=1)
// 결과: tests/out/export/files/* + 콘솔 표
const path = require('node:path')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { chromium } = require('playwright')

const URL = process.env.EXPORT_URL || 'http://localhost:5197/'
const ROOT = path.join(__dirname, '..', '..')
const OUT = path.join(ROOT, 'tests', 'out', 'export')
const FILES = path.join(OUT, 'files')
const SCENE = path.join(ROOT, 'tests', 'assets', 'scene.jpg')
const EXIF_JPG = path.join(ROOT, 'tests', 'decode', 'assets', 'exif.jpg')
const DNG = path.join(ROOT, 'tests', 'decode', 'assets', 'scene.dng')
const HEIC = path.join(ROOT, 'tests', 'decode', 'assets', 'rot.heic')
const INSPECT = path.join(__dirname, 'inspect.py')
const KEY = 'hyeonsangsil.export'

const BASE = { format: 'jpeg', quality: 90, sizeMode: 'original', percent: 50, absKind: 'long', absPixels: 1920, megapixels: 12, fixedW: 1080, fixedH: 1350, fit: 'cover', padColor: '#ffffff', upscale: false, suffix: '-edit', keepExif: true }

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`)
}

const py = (...args) => JSON.parse(execFileSync('python3', [INSPECT, ...args], { encoding: 'utf8' }))
const info = (file) => py('info', file)[0]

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

async function openFiles(page, files) {
  const btn = (await page.locator('.empty .btn').count()) > 0 ? '.empty .btn' : '.topbar-open'
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator(btn).first().click()])
  await chooser.setFiles(files)
  await waitReady(page, path.basename(files[0]))
}

const selectDoc = async (page, name) => {
  await page.evaluate((name) => {
    const s = window.__editor.getState()
    s.selectDoc(s.docs.find((d) => d.name === name).id)
  }, name)
  await waitReady(page, name)
}

const setLast = (page, patch) =>
  page.evaluate(
    ([key, last]) => {
      const cur = JSON.parse(localStorage.getItem(key) || '{}')
      localStorage.setItem(key, JSON.stringify({ ...cur, last }))
    },
    [KEY, { ...BASE, ...patch }],
  )

async function openDialog(page) {
  await page.locator('.topbar-export').click()
  await page.waitForSelector('.xp')
}

const facts = (page) =>
  page.evaluate(() => {
    const dd = [...document.querySelectorAll('.xp-facts dd')].map((x) => x.textContent.trim())
    return { size: dd[0], pixels: dd[1], bytes: dd[2], space: dd[3], name: dd[4] }
  })

/** 저장된 이전 값으로 창을 열어 한 장 내보내고 받은 파일 경로를 돌려준다 */
async function exportOne(page, patch, saveAs) {
  await setLast(page, patch)
  await openDialog(page)
  // 예상 용량이 나올 때까지
  await page.waitForFunction(() => /MB|KB/.test(document.querySelectorAll('.xp-facts dd')[2]?.textContent ?? ''), null, { timeout: 60000 })
  const shown = await facts(page)
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 180000 }), page.locator('.dialog-foot .btn[data-variant="primary"]').click()])
  const name = download.suggestedFilename()
  const file = path.join(FILES, saveAs ?? name)
  await download.saveAs(file)
  await page.waitForSelector('.xp', { state: 'detached', timeout: 30000 })
  return { file, name, shown }
}

async function run() {
  fs.rmSync(FILES, { recursive: true, force: true })
  fs.mkdirSync(FILES, { recursive: true })
  // 로캘이 비어 있으면 헤드리스 Chromium 이 한글 파일 이름을 'download' 로 바꾼다
  const browser = await chromium.launch({ env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' } })
  // 개발 서버가 처음 묶음을 만들며 새로 고칠 수 있어 한 번 데운다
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
  await openFiles(page, [SCENE, EXIF_JPG, DNG, HEIC])

  // ───────── 크기 네 방식 ─────────
  const sizeCases = [
    ['원본', { sizeMode: 'original' }, 1800, 1200],
    ['비율 50%', { sizeMode: 'percent', percent: 50 }, 900, 600],
    ['비율 25%(30% 미만)', { sizeMode: 'percent', percent: 25 }, 450, 300],
    ['비율 10%', { sizeMode: 'percent', percent: 10 }, 180, 120],
    ['절댓값 긴 변 1000', { sizeMode: 'absolute', absKind: 'long', absPixels: 1000 }, 1000, 667],
    ['절댓값 짧은 변 500', { sizeMode: 'absolute', absKind: 'short', absPixels: 500 }, 750, 500],
    ['절댓값 가로 640', { sizeMode: 'absolute', absKind: 'width', absPixels: 640 }, 640, 427],
    ['절댓값 세로 480', { sizeMode: 'absolute', absKind: 'height', absPixels: 480 }, 720, 480],
    ['절댓값 긴 변 3000(확대 막음)', { sizeMode: 'absolute', absKind: 'long', absPixels: 3000 }, 1800, 1200],
    ['절댓값 긴 변 3000(확대 켬)', { sizeMode: 'absolute', absKind: 'long', absPixels: 3000, upscale: true }, 3000, 2000],
    ['고정 1080×1080 채우기', { sizeMode: 'fixed', fixedW: 1080, fixedH: 1080, fit: 'cover' }, 1080, 1080],
    ['고정 1080×1350 채우기(확대 막음)', { sizeMode: 'fixed', fixedW: 1080, fixedH: 1350, fit: 'cover' }, 960, 1200],
    ['고정 1080×1350 채우기(확대 켬)', { sizeMode: 'fixed', fixedW: 1080, fixedH: 1350, fit: 'cover', upscale: true }, 1080, 1350],
    ['고정 1920×1080 채우기(확대 막음)', { sizeMode: 'fixed', fixedW: 1920, fixedH: 1080, fit: 'cover' }, 1800, 1013],
    ['고정 1080×1350 안에 맞추기(흰 여백)', { sizeMode: 'fixed', fixedW: 1080, fixedH: 1350, fit: 'contain' }, 1080, 1350],
    ['고정 1080×1080 안에 맞추기(검은 여백)', { sizeMode: 'fixed', fixedW: 1080, fixedH: 1080, fit: 'contain', padColor: '#000000' }, 1080, 1080],
    ['고정 1080×1080 긴 변만', { sizeMode: 'fixed', fixedW: 1080, fixedH: 1080, fit: 'inside' }, 1080, 720],
    ['고정 300×200 채우기(30% 미만)', { sizeMode: 'fixed', fixedW: 300, fixedH: 300, fit: 'cover' }, 300, 300],
  ]
  await selectDoc(page, 'scene.jpg')
  const made = {}
  const kbOf = (s) => (/MB/.test(s) ? 1024 : 1) * Number(/([\d.]+)\s*(?:KB|MB)/.exec(s)?.[1] ?? NaN)
  let worst = 0
  let i = 0
  for (const [label, patch, w, h] of sizeCases) {
    const r = await exportOne(page, patch, `size-${String(++i).padStart(2, '0')}.jpg`)
    const f = info(r.file)
    made[label] = r.file
    if (i === 1) check('파일 이름: 원본 이름 + 붙임말', r.name === 'scene-edit.jpg' && r.shown.name === 'scene-edit.jpg' && r.shown.space === 'sRGB', `${r.name} · 색 공간 ${r.shown.space}`)
    worst = Math.max(worst, Math.abs(kbOf(r.shown.bytes) - fs.statSync(r.file).size / 1024) / (fs.statSync(r.file).size / 1024))
    check(`크기: ${label}`, f.width === w && f.height === h && f.format === 'JPEG' && r.shown.size === `${w} × ${h} px`, `파일 ${f.width}×${f.height}, 화면 ${r.shown.size}, 예상 ${r.shown.bytes}, 실제 ${Math.round(fs.statSync(r.file).size / 1024)} KB`)
  }

  check('예상 용량: 열여덟 크기 모두 실제의 ±20% 안', worst < 0.2, `가장 큰 어긋남 ${(worst * 100).toFixed(1)}%`)

  // 화소: 줄인 결과 · 가운데 자르기가 맞는가(원본 내보낸 것을 Pillow 로 같은 크기로 맞춰 견줌)
  const ref = made['원본']
  const cmp = [
    ['비율 50%', 900, 600, 'fit', 2.5],
    ['비율 25%(30% 미만)', 450, 300, 'fit', 3],
    ['비율 10%', 180, 120, 'fit', 3.5],
    ['고정 1080×1080 채우기', 1080, 1080, 'cover', 2.5],
    ['고정 1920×1080 채우기(확대 막음)', 1800, 1013, 'cover', 2.5],
    ['고정 300×200 채우기(30% 미만)', 300, 300, 'cover', 3.5],
    ['절댓값 긴 변 3000(확대 켬)', 3000, 2000, 'fit', 2.5],
  ]
  for (const [label, w, h, mode, tol] of cmp) {
    const d = py('diff', made[label], ref, String(w), String(h), mode)
    check(`화소: ${label} = Pillow ${mode}`, d.size && d.meanDiff < tol, `평균 차이 ${d.meanDiff} (한도 ${tol}), 최대 ${d.maxDiff}`)
  }
  {
    const f = info(made['고정 1080×1350 안에 맞추기(흰 여백)'])
    const white = (c) => c.every((x) => x >= 250)
    check('안에 맞추기: 위아래 흰 여백 + 가운데 사진', white(f.corner) && white(f.midTop) && white(f.cornerBR) && !white(f.center) && !white(f.midLeft), `귀 ${f.corner} 위 ${f.midTop} 왼쪽 가운데 ${f.midLeft} 가운데 ${f.center}`)
    const g = info(made['고정 1080×1080 안에 맞추기(검은 여백)'])
    const black = (c) => c.every((x) => x <= 5)
    check('안에 맞추기: 검은 여백', black(g.corner) && black(g.midTop) && !black(g.center), `귀 ${g.corner} 가운데 ${g.center}`)
  }

  // ───────── 형식 ─────────
  const formats = await (async () => {
    await openDialog(page)
    const list = await page.evaluate(() => [...document.querySelectorAll('.tabs[aria-label="파일 형식"] .tab')].map((x) => x.textContent))
    await page.keyboard.press('Escape')
    await page.waitForSelector('.xp', { state: 'detached' })
    return list
  })()
  check('형식: 인코딩되는 것만 보인다', formats.includes('JPEG') && formats.includes('PNG'), formats.join(' · '))
  for (const [fmt, ext, pil] of [
    ['png', 'png', 'PNG'],
    ['webp', 'webp', 'WEBP'],
    ['avif', 'avif', 'AVIF'],
  ]) {
    if (!formats.some((x) => x.toLowerCase() === fmt)) {
      console.log(`skip 형식 ${fmt} — 이 브라우저는 인코딩하지 못해 고르는 칸에 없다`)
      continue
    }
    const r = await exportOne(page, { format: fmt, quality: 80, sizeMode: 'absolute', absKind: 'long', absPixels: 800 })
    const f = info(r.file)
    check(`형식: ${fmt}`, f.format === pil && r.name === `scene-edit.${ext}` && f.width === 800, `${r.name} ${f.format} ${f.width}×${f.height} ${Math.round(fs.statSync(r.file).size / 1024)} KB (예상 ${r.shown.bytes})`)
  }
  {
    const lo = await exportOne(page, { quality: 40, sizeMode: 'percent', percent: 50 }, 'q40.jpg')
    const hi = await exportOne(page, { quality: 98, sizeMode: 'percent', percent: 50 }, 'q98.jpg')
    const a = fs.statSync(lo.file).size
    const b = fs.statSync(hi.file).size
    check('품질: 낮으면 파일이 작다', a < b * 0.6, `q40 ${Math.round(a / 1024)} KB · q98 ${Math.round(b / 1024)} KB`)
    const kb = (s) => Number(/([\d.]+)\s*KB/.exec(s)?.[1] ?? NaN)
    check('예상 용량: 작은 크기는 실제와 같다', Math.abs(kb(lo.shown.bytes) - a / 1024) <= 1.5 && Math.abs(kb(hi.shown.bytes) - b / 1024) <= 1.5, `q40 예상 ${lo.shown.bytes} · q98 예상 ${hi.shown.bytes}`)
  }

  // ───────── EXIF ─────────
  await selectDoc(page, 'exif.jpg')
  {
    const r = await exportOne(page, { sizeMode: 'original' })
    const f = info(r.file)
    check('EXIF(JPEG 원본): 방향 1 · 촬영 정보 유지 · 그림은 돌린 모습', f.exif.Orientation === 1 && f.exif.Make === 'Hyeonsang' && f.exif.Model === 'Test Cam J' && f.sub.ISO === 400 && Math.abs(f.sub.ExposureTime - 1 / 125) < 1e-6 && f.sub.LensModel === 'Test 24mm F4' && f.sub.DateTimeOriginal === '2026:05:17 14:23:05' && f.width === 450 && f.height === 300, JSON.stringify({ w: f.width, h: f.height, ...f.exif, ...f.sub }))
    const d = py('diff', r.file, EXIF_JPG, '450', '300', 'fit')
    check('EXIF(JPEG 원본): 화소도 돌린 원본과 같다', d.meanDiff < 3, `평균 차이 ${d.meanDiff}`)
    const off = await exportOne(page, { sizeMode: 'original', keepExif: false }, 'exif-off.jpg')
    const g = info(off.file)
    check('EXIF 끄기: 넣지 않는다', g.exifBytes === 0 && Object.keys(g.exif).length === 0, `exif ${g.exifBytes} 바이트`)
  }
  await selectDoc(page, 'scene.dng')
  {
    const meta = await page.evaluate(() => window.__editor.getState().current().meta)
    const r = await exportOne(page, { sizeMode: 'absolute', absKind: 'long', absPixels: 600 })
    const f = info(r.file)
    const want = (a, b) => (b === undefined ? a === undefined : a === b)
    check('EXIF(RAW): 촬영 정보로 새로 쓴다', f.exif.Orientation === 1 && f.sub.ColorSpace === 1 && f.sub.PixelXDimension === f.width && f.sub.PixelYDimension === f.height && want(f.exif.Make, meta.make) && want(f.exif.Model, meta.model) && want(f.sub.ISO, meta.iso), `meta ${JSON.stringify({ make: meta.make, model: meta.model, iso: meta.iso, shutter: meta.shutter, aperture: meta.aperture, focal: meta.focalLength, takenAt: meta.takenAt })} → 파일 ${JSON.stringify({ ...f.exif, ...f.sub })}`)
    check('RAW: 이름은 원본 이름 + 붙임말', r.name === 'scene-edit.jpg', r.name)
  }
  await selectDoc(page, 'rot.heic')
  {
    const meta = await page.evaluate(() => {
      const s = window.__editor.getState()
      return { w: s.current().width, h: s.current().height, meta: s.current().meta }
    })
    const r = await exportOne(page, { sizeMode: 'original', suffix: '_웹' })
    const f = info(r.file)
    check('HEIC: 방향 1 · 화면과 같은 방향 · 붙임말', f.width === meta.w && f.height === meta.h && (f.exifBytes === 0 || f.exif.Orientation === 1) && r.name === 'rot_웹.jpg', `${r.name} ${f.width}×${f.height} exif ${JSON.stringify(f.exif)} (화면 ${meta.w}×${meta.h})`)
  }

  // ───────── 이전 값 · 자주 쓰는 값(화면으로) ─────────
  await selectDoc(page, 'scene.jpg')
  await page.evaluate((key) => localStorage.removeItem(key), KEY)
  await openDialog(page)
  const favNames = () => page.evaluate(() => [...document.querySelectorAll('.xp-fav-pick')].map((x) => x.textContent))
  check('자주 쓰는 값: 처음 넷', (await favNames()).length === 4, (await favNames()).join(' / '))
  await page.locator('.xp-fav-pick', { hasText: '인스타 세로' }).click()
  let shown = await facts(page)
  check('자주 쓰는 값 고르기: 인스타 세로', shown.size === '960 × 1200 px' && (await page.locator('.xp-fav[data-current]').count()) === 1, shown.size)
  await page.locator('.xf-check', { hasText: '원본보다 크게' }).click()
  shown = await facts(page)
  check('확대 켜기: 1080 × 1350', shown.size === '1080 × 1350 px', shown.size)
  // 고정 화소 칸에 직접 입력
  await page.locator('input[aria-label="가로 화소"]').fill('1600')
  await page.locator('input[aria-label="세로 화소"]').fill('900')
  await page.locator('.tabs[aria-label="비율이 다를 때"] .tab', { hasText: '안에 맞추기' }).click()
  await page.locator('.tabs[aria-label="파일 형식"] .tab', { hasText: 'PNG' }).click()
  await page.locator('#xp-suffix').fill('-web')
  shown = await facts(page)
  check('직접 입력: 1600 × 900 PNG -web', shown.size === '1600 × 900 px' && shown.name === 'scene-web.png', `${shown.size} ${shown.name}`)
  // 이름 붙여 저장
  await page.locator('.xp-favs .btn', { hasText: '지금 설정 저장' }).click()
  await page.locator('.xp-fav-new input').fill('블로그 1600')
  await page.locator('.xp-fav-new .btn', { hasText: '저장' }).click()
  check('자주 쓰는 값 저장', (await favNames()).includes('블로그 1600') && (await page.locator('.xp-fav[data-current]').innerText()) === '블로그 1600', (await favNames()).join(' / '))
  // 처음 넣어 둔 것 둘 지우기
  await page.locator('.xp-fav-del[aria-label="정사각 1080 지우기"]').click()
  await page.locator('.xp-fav-del[aria-label="원본 크기 JPEG 95 지우기"]').click()
  check('처음 넣어 둔 것도 지울 수 있다', (await favNames()).length === 3 && (await page.locator('.xp-favs .btn', { hasText: '처음 목록 되살리기' }).count()) === 1, (await favNames()).join(' / '))
  await page.waitForTimeout(500)
  await page.keyboard.press('Escape')
  await page.waitForSelector('.xp', { state: 'detached' })
  await page.reload()
  await page.waitForSelector('.empty')
  await openFiles(page, [SCENE, EXIF_JPG, DNG])
  await openDialog(page)
  shown = await facts(page)
  const names = await favNames()
  check('새로 고쳐도 이전 값 · 자주 쓰는 값이 남는다', shown.size === '1600 × 900 px' && shown.name === 'scene-web.png' && names.length === 3 && names.includes('블로그 1600'), `${shown.size} ${shown.name} · ${names.join(' / ')}`)
  await page.locator('.xp-favs .btn', { hasText: '처음 목록 되살리기' }).click()
  check('처음 목록 되살리기', (await favNames()).length === 5 && (await favNames()).includes('블로그 1600'), (await favNames()).join(' / '))
  await page.locator('.xp-fav-del[aria-label="블로그 1600 지우기"]').click()
  check('내가 만든 것 지우기', (await favNames()).length === 4, (await favNames()).join(' / '))
  await page.screenshot({ path: path.join(OUT, 'run-dialog.png') })

  // ───────── 여러 장: 필름스트립에서 고른 것만 ─────────
  {
    await page.keyboard.press('Escape')
    await page.waitForSelector('.xp', { state: 'detached' })
    // Ctrl+누르기로 한 장 더 고른다
    await page.locator('.strip-pick[aria-label="scene.dng"]').click({ modifiers: ['Control'] })
    await openDialog(page)
    const tabs = await page.evaluate(() => [...document.querySelectorAll('.tabs[aria-label="내보낼 사진"] .tab')].map((x) => x.textContent))
    await page.locator('.tabs[aria-label="내보낼 사진"] .tab', { hasText: '고른 2장' }).click()
    const box = page.locator('.xf-check', { hasText: '폴더를 골라' }).locator('input')
    if ((await box.count()) && (await box.isChecked())) await box.uncheck()
    const got = []
    page.on('download', (d) => got.push(d.suggestedFilename()))
    await page.locator('.dialog-foot .btn[data-variant="primary"]', { hasText: '2장 내보내기' }).click()
    await page.waitForSelector('.xp', { state: 'detached', timeout: 180000 })
    await page.waitForTimeout(400)
    page.removeAllListeners('download')
    check('여러 장(고른 것): 지금 사진 + 고른 사진만', tabs.join() === '이 사진,고른 2장,전부 3장' && got.join() === 'scene-web.png,scene-web-2.png', `${tabs.join(' / ')} → ${got.join(', ')}`)
    await page.evaluate(() => window.__editor.getState().clearSelection())
    await openDialog(page)
  }

  // ───────── 여러 장: 하나씩 내려받기 ─────────
  await page.locator('.tabs[aria-label="내보낼 사진"] .tab', { hasText: '전부 3장' }).click()
  await page.locator('.tabs[aria-label="파일 형식"] .tab', { hasText: 'JPEG' }).click()
  await page.locator('.tabs[aria-label="크기 정하는 법"] .tab', { hasText: '절댓값' }).click()
  await page.locator('input[aria-label="화소"]').fill('500')
  const folderCheck = page.locator('.xf-check', { hasText: '폴더를 골라' })
  const hasFolder = (await folderCheck.count()) === 1
  if (hasFolder) await folderCheck.click()
  const downloads = []
  page.on('download', (d) => downloads.push(d))
  await page.locator('.dialog-foot .btn[data-variant="primary"]', { hasText: '3장 내보내기' }).click()
  await page.waitForSelector('.xp-run')
  await page.screenshot({ path: path.join(OUT, 'run-progress.png') })
  await page.waitForSelector('.xp', { state: 'detached', timeout: 180000 })
  await page.waitForTimeout(500)
  const batch = []
  for (const d of downloads) {
    const file = path.join(FILES, `batch-${d.suggestedFilename()}`)
    await d.saveAs(file)
    batch.push({ name: d.suggestedFilename(), ...info(file) })
  }
  page.removeAllListeners('download')
  // scene.jpg 와 scene.dng 는 같은 이름 → 번호
  check('여러 장(내려받기): 3장 · 겹치는 이름에 번호 · 같은 설정', batch.length === 3 && batch.map((b) => b.name).join() === 'scene-web.jpg,exif-web.jpg,scene-web-2.jpg' && batch.every((b) => Math.max(b.width, b.height) === 500 || b.name === 'exif-web.jpg'), batch.map((b) => `${b.name} ${b.width}×${b.height}`).join(' · '))
  check('여러 장: 끝나면 처음 보던 사진으로', (await page.evaluate(() => window.__editor.getState().current().name)) === 'scene.jpg')

  // ───────── 여러 장: 폴더에 저장(고르는 창은 시험에서 브라우저 안 저장소로 바꿔 끼운다) ─────────
  if (hasFolder) {
    await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory()
      const dir = await root.getDirectoryHandle('export-test', { create: true })
      for await (const name of dir.keys()) await dir.removeEntry(name)
      window.showDirectoryPicker = async () => dir
    })
    const runFolder = async () => {
      await openDialog(page)
      await page.locator('.tabs[aria-label="내보낼 사진"] .tab', { hasText: '전부 3장' }).click()
      const box = page.locator('.xf-check', { hasText: '폴더를 골라' }).locator('input')
      if (!(await box.isChecked())) await box.check()
      await page.locator('.dialog-foot .btn[data-variant="primary"]').click()
      await page.waitForSelector('.xp', { state: 'detached', timeout: 180000 })
    }
    await runFolder()
    await runFolder()
    const listed = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory()
      const dir = await root.getDirectoryHandle('export-test')
      const out = []
      for await (const [name, h] of dir.entries()) {
        const f = await h.getFile()
        const head = new Uint8Array(await f.slice(0, 3).arrayBuffer())
        out.push({ name, size: f.size, jpeg: head[0] === 0xff && head[1] === 0xd8 })
      }
      return out.sort((a, b) => a.name.localeCompare(b.name))
    })
    const want = ['exif-web-2.jpg', 'exif-web.jpg', 'scene-web-2.jpg', 'scene-web-3.jpg', 'scene-web-4.jpg', 'scene-web.jpg']
    check('여러 장(폴더): 두 번 저장해도 덮어쓰지 않고 번호', listed.map((x) => x.name).join() === want.join() && listed.every((x) => x.jpeg && x.size > 2000), listed.map((x) => `${x.name} ${Math.round(x.size / 1024)}KB`).join(' · '))
    const toast = await page.locator('.toast').last().innerText().catch(() => '')
    check('여러 장(폴더): 끝 알림', /3장을 고른 폴더에 저장/.test(toast), toast.replace(/\n/g, ' '))
  } else console.log('skip 폴더 저장 — showDirectoryPicker 없음')

  // ───────── 실패 안내 ─────────
  {
    // 한 장을 깨진 파일로 바꿔 열기 실패를 만든다
    const bad = path.join(OUT, 'broken.jpg')
    fs.writeFileSync(bad, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 7)]))
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.topbar-open').click()])
    await chooser.setFiles([bad])
    await page.waitForFunction(() => window.__editor.getState().current()?.status === 'error', null, { timeout: 30000 })
    await selectDoc(page, 'scene.jpg')
    await openDialog(page)
    const tabs = await page.evaluate(() => [...document.querySelectorAll('.tabs[aria-label="내보낼 사진"] .tab')].map((x) => x.textContent))
    check('열지 못한 사진은 대상에서 뺀다', tabs.join() === '이 사진,전부 3장', tabs.join())
    // 내보내는 중 문서가 닫히면 그 장만 실패로 남고 나머지는 이어진다
    await page.locator('.tabs[aria-label="내보낼 사진"] .tab', { hasText: '전부 3장' }).click()
    const box = page.locator('.xf-check', { hasText: '폴더를 골라' }).locator('input')
    if ((await box.count()) && (await box.isChecked())) await box.uncheck()
    const got = []
    page.on('download', (d) => got.push(d.suggestedFilename()))
    await page.evaluate(() => {
      const s = window.__editor.getState()
      const victim = s.docs.find((d) => d.name === 'scene.dng').id
      const stop = window.__editor.subscribe((st) => {
        if (st.currentId === victim) return
        if (st.docs.some((d) => d.name === 'exif.jpg' && d.id === st.currentId)) {
          stop()
          setTimeout(() => window.__editor.getState().closeDoc(victim), 0)
        }
      })
    })
    await page.locator('.dialog-foot .btn[data-variant="primary"]').click()
    await page.waitForSelector('.xp-result', { timeout: 120000 })
    const text = await page.locator('.xp-result').innerText()
    await page.screenshot({ path: path.join(OUT, 'run-result.png') })
    check('실패 안내: 까닭 + 다음 할 일, 나머지는 저장', /2장을 저장했고 1장은 못 했어요/.test(text) && /scene\.dng/.test(text) && /닫혔어요\. 다시 열어서/.test(text) && got.length === 2, `${text.replace(/\n/g, ' | ')} · 받은 파일 ${got.join(', ')}`)
    page.removeAllListeners('download')
    await page.locator('.dialog-foot .btn', { hasText: '닫기' }).click()
    await page.waitForSelector('.xp-result', { state: 'detached' })
  }

  // ───────── 큰 사진: 진행 · 취소 · 멈춤 ─────────
  if (!process.env.EXPORT_SKIP_BIG) {
    const big = path.join(OUT, 'in24.jpg')
    execFileSync('python3', ['-c', `from PIL import Image; Image.open(r'${SCENE}').resize((6000, 4000), Image.BICUBIC).save(r'${big}', quality=90)`])
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.topbar-open').click()])
    await chooser.setFiles([big])
    await waitReady(page, 'in24.jpg')
    await setLast(page, { sizeMode: 'original', quality: 90 })
    await openDialog(page)
    await page.waitForFunction(() => /MB|KB/.test(document.querySelectorAll('.xp-facts dd')[2]?.textContent ?? ''), null, { timeout: 60000 })
    const before = await facts(page)
    // 화면이 얼마나 멈추는지: 프레임 사이 틈
    await page.evaluate(() => {
      window.__gaps = []
      let last = performance.now()
      const tick = () => {
        const now = performance.now()
        window.__gaps.push(now - last)
        last = now
        window.__raf = requestAnimationFrame(tick)
      }
      window.__raf = requestAnimationFrame(tick)
    })
    const t0 = Date.now()
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 300000 }), page.locator('.dialog-foot .btn[data-variant="primary"]').click()])
    const ms = Date.now() - t0
    const gaps = await page.evaluate(() => {
      cancelAnimationFrame(window.__raf)
      const g = window.__gaps.slice(2).sort((a, b) => a - b)
      return { max: Math.round(g[g.length - 1]), p95: Math.round(g[Math.floor(g.length * 0.95)]), n: g.length }
    })
    const file = path.join(FILES, 'big-24mp.jpg')
    await download.saveAs(file)
    const f = info(file)
    const real = fs.statSync(file).size
    const est = Number(/([\d.]+)\s*MB/.exec(before.bytes)?.[1] ?? NaN) * 1024 * 1024
    check('큰 사진(2,400만 화소): 원본 크기로 나온다', f.width === 6000 && f.height === 4000, `${f.width}×${f.height}, ${ms}ms, 프레임 틈 최대 ${gaps.max}ms · 95% ${gaps.p95}ms (${gaps.n}프레임)`)
    check('큰 사진: 예상 용량이 실제의 ±35% 안', Math.abs(est - real) / real < 0.35, `예상 ${before.bytes} · 실제 ${(real / 1048576).toFixed(2)} MB`)
    const d = py('diff', file, SCENE, '6000', '4000', 'fit')
    check('큰 사진: 타일 이음매 없이 원본과 같다', d.meanDiff < 2.5, `평균 차이 ${d.meanDiff}`)
    await page.waitForSelector('.xp', { state: 'detached', timeout: 30000 })

    // 취소
    await openDialog(page)
    let leaked = 0
    page.on('download', () => leaked++)
    await page.locator('.dialog-foot .btn[data-variant="primary"]').click()
    await page.waitForFunction(() => Number(document.querySelector('.xp-bar')?.value ?? 0) > 0.15, null, { timeout: 120000 })
    await page.locator('.dialog-foot .btn', { hasText: '취소' }).click()
    await page.waitForSelector('.xp-run', { state: 'detached', timeout: 30000 })
    await page.waitForTimeout(1500)
    const said = await page.locator('.xf-notice').innerText().catch(() => '')
    const still = (await page.locator('.xp').count()) === 1
    await page.screenshot({ path: path.join(OUT, 'run-cancel.png') })
    check('취소: 파일이 나오지 않고 창은 그대로', leaked === 0 && still && /취소했어요/.test(said), `받은 파일 ${leaked} · 창 안 알림 "${said.replace(/\n/g, ' ')}"`)
    // 내보내는 중에 창을 닫으면 멈추고 바깥 알림으로 알린다(바쁜 동안 Esc 는 듣지 않는다 — 닫기 단추로)
    await page.locator('.dialog-foot .btn[data-variant="primary"]').click()
    await page.waitForFunction(() => Number(document.querySelector('.xp-bar')?.value ?? 0) > 0.15, null, { timeout: 120000 })
    await page.keyboard.press('Escape')
    await page.waitForTimeout(100)
    check('내보내는 중 Esc: 창이 닫히지 않는다', (await page.locator('.xp').count()) === 1 && (await page.locator('.xp-run').count()) === 1)
    await page.locator('.dialog-head button').click()
    await page.waitForSelector('.xp', { state: 'detached', timeout: 30000 })
    await page.waitForFunction(() => /내보내기를 멈췄어요/.test(document.querySelector('.toaster')?.textContent ?? ''), null, { timeout: 30000 }).catch(() => null)
    await page.waitForTimeout(1500)
    const stopped = await page.locator('.toast').last().innerText().catch(() => '')
    check('내보내는 중 창 닫기: 멈추고 알린다', leaked === 0 && /내보내기를 멈췄어요/.test(stopped), `받은 파일 ${leaked} · 알림 "${stopped.replace(/\n/g, ' ')}"`)
    page.removeAllListeners('download')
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
