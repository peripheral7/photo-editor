// 색을 건드리지 않고(그대로 · 기울임만) 내보내면 원본과 같은 색인가
//   node tests/integrate2/identity.cjs
const path = require('node:path')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const L = require('./lib.cjs')
const { check } = L
const URL = process.env.INT_URL || 'http://localhost:5295/'
const DL = path.join(L.OUT, 'files')

const PY = `
import sys, json
from PIL import Image, ImageChops, ImageStat
src = Image.open(sys.argv[1]).convert('RGB')
out = Image.open(sys.argv[2]).convert('RGB')
if sys.argv[3] == 'full':
    d = ImageStat.Stat(ImageChops.difference(src, out))
    print(json.dumps({'size': out.size, 'same': src.size == out.size, 'mean': sum(d.mean) / 3, 'max': max(e[1] for e in d.extrema)}))
else:
    def mid(im):
        w, h = im.size
        return ImageStat.Stat(im.crop((w // 2 - 150, h // 2 - 150, w // 2 + 150, h // 2 + 150))).mean
    a, b = mid(src), mid(out)
    print(json.dumps({'size': out.size, 'src': a, 'out': b, 'mean': sum(abs(x - y) for x, y in zip(a, b)) / 3}))
`

;(async () => {
  fs.mkdirSync(DL, { recursive: true })
  const { browser, page, errors, outside } = await L.boot(URL, { width: 1600, height: 1000 })
  const cmp = (file, mode) => JSON.parse(execFileSync('python3', ['-c', PY, L.FILES.scene, file, mode], { encoding: 'utf8' }))
  const exportPng = async (name) => {
    await page.locator('.topbar-export').click()
    await page.waitForSelector('dialog[open] .xp')
    await page.locator('dialog[open] .tabs[aria-label="파일 형식"] .tab', { hasText: /^PNG$/ }).click()
    await page.locator('dialog[open] .tabs[aria-label="크기 정하는 법"] .tab', { hasText: /^원본$/ }).click()
    await page.waitForTimeout(500)
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.locator('.dialog-foot .btn[data-variant="primary"]').click()])
    const file = path.join(DL, `identity-${name}.png`)
    await download.saveAs(file)
    await page.waitForTimeout(400)
    if ((await page.locator('dialog[open]').count()) > 0) await page.keyboard.press('Escape')
    return file
  }
  try {
    await L.openFiles(page, [L.FILES.scene])
    const a = cmp(await exportPng('plain'), 'full')
    check('아무것도 안 바꾸고 내보내기 = 원본', a.same && a.mean < 0.6 && a.max <= 3, `크기 ${a.size} 평균 차이 ${a.mean.toFixed(3)} 가장 큰 차이 ${a.max} (0..255, 원본 JPEG 을 PNG 로)`)
    await page.evaluate(() => window.__editor.getState().setTab('crop'))
    await page.waitForTimeout(300)
    const box = page.locator('.crop-panel input[aria-label="기울임 값"]')
    await box.fill('3')
    await box.press('Enter')
    await page.locator('.crop-actions .btn', { hasText: /^적용$/ }).click()
    await page.waitForTimeout(400)
    const b = cmp(await exportPng('straighten'), 'mid')
    check('기울임만 주고 내보내기 → 가운데 색 그대로', b.mean < 1.5, `크기 ${b.size} 가운데 평균 원본 ${b.src.map((x) => x.toFixed(1))} → 결과 ${b.out.map((x) => x.toFixed(1))}`)
  } catch (err) {
    check('멈춤', false, String(err && err.stack ? err.stack : err).slice(0, 600))
  }
  const ok = L.summary(errors, outside)
  await browser.close()
  process.exit(ok ? 0 : 1)
})()
