// 예상 용량이 얼마나 맞는지: 창이 쓰는 어림(진짜 배율 띠) 대 진짜 크기로 인코딩한 파일
//   npx vite --config tests/export/vite.config.ts &
//   node tests/export/estimate.cjs [사진 …]      (없으면 tests/assets/scene.jpg 를 6000×4000 으로 키운 것)
const path = require('node:path')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { chromium } = require('playwright')

const URL = process.env.EXPORT_URL || 'http://localhost:5197/'
const ROOT = path.join(__dirname, '..', '..')
const OUT = path.join(ROOT, 'tests', 'out', 'export')
/** 이 안이면 통과(%). WebP 는 얇은 띠에서 덜 줄어 매끈한 그림을 크게 어림한다 */
const LIMIT = { jpeg: 20, png: 20, webp: 30, avif: 30 }

async function run() {
  fs.mkdirSync(OUT, { recursive: true })
  let files = process.argv.slice(2)
  if (files.length === 0) {
    const big = path.join(OUT, 'in24.jpg')
    if (!fs.existsSync(big)) execFileSync('python3', ['-c', `from PIL import Image; Image.open(r'${path.join(ROOT, 'tests', 'assets', 'scene.jpg')}').resize((6000, 4000), Image.BICUBIC).save(r'${big}', quality=90)`])
    files = [big]
  }
  const browser = await chromium.launch()
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage()
  await page.goto(URL)
  await page.waitForFunction(() => window.__editor, null, { timeout: 60000 })
  await page.waitForTimeout(2500)
  await page.goto(URL)
  await page.waitForSelector('.empty, .viewport')
  const worst = {}
  let failed = 0
  for (const file of files) {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator((await page.locator('.empty .btn').count()) > 0 ? '.empty .btn' : '.topbar-open').first().click()])
    await chooser.setFiles([file])
    await page.waitForFunction(
      (name) => {
        const s = window.__editor.getState()
        const d = s.current()
        return d && d.name === name && s.shownId === s.currentId && d.status === 'ready' && d.stats
      },
      path.basename(file),
      { timeout: 180000 },
    )
    const rows = await page.evaluate(async () => {
      const ex = await import('/src/export/index.ts')
      const s = window.__editor.getState()
      const d = s.current()
      const src = { width: d.width, height: d.height, linearSource: d.linearSource }
      const formats = await ex.supportedFormats()
      const cases = [
        ['원본', { sizeMode: 'original' }],
        ['60%', { sizeMode: 'percent', percent: 60 }],
        ['25%', { sizeMode: 'percent', percent: 25 }],
        ['4000×4000 채우기', { sizeMode: 'fixed', fixedW: 4000, fixedH: 4000, fit: 'cover' }],
        ['그레인 40 원본', { sizeMode: 'original' }, { grain: 40 }],
      ]
      const out = []
      for (const [label, patch, fx] of cases) {
        const settings = { ...ex.DEFAULT_SETTINGS, ...patch }
        let params = s.exportParams(d.id)
        if (fx) params = { ...params, effects: { ...params.effects, ...fx } }
        const t0 = performance.now()
        const draft = await ex.renderDraft(s.getRenderer(), params, src, settings)
        const draftMs = performance.now() - t0
        const full = await ex.renderOne(s.getRenderer(), params, src, settings)
        for (const format of formats)
          for (const quality of format === 'png' ? [100] : [70, 90]) {
            const real = (await ex.encodeCanvas(full.canvas, format, quality)).size
            const est = await ex.estimateDraft(draft, { format, quality })
            out.push({ label, size: `${full.canvas.width}×${full.canvas.height}`, format, quality, real, guess: est.bytes, exact: est.exact, draftMs: Math.round(draftMs), strips: draft.strips ? draft.strips.map((c) => `${c.width}×${c.height}`).join(' ') : '' })
          }
      }
      return out
    })
    console.log(`\n${path.basename(file)}`)
    let last = ''
    for (const r of rows) {
      const err = ((r.guess - r.real) / r.real) * 100
      worst[r.format] = Math.max(worst[r.format] ?? 0, Math.abs(err))
      if (Math.abs(err) > LIMIT[r.format]) failed++
      if (last !== r.label) console.log(`  ${r.label} ${r.size} · 미리 그리기 ${r.draftMs}ms${r.strips ? ` · 띠 ${r.strips}` : ' · 진짜 크기'}`)
      last = r.label
      console.log(`    ${Math.abs(err) <= LIMIT[r.format] ? 'ok  ' : 'FAIL'} ${r.format.padEnd(5)} q${String(r.quality).padEnd(3)} 진짜 ${(r.real / 1024).toFixed(0).padStart(6)} KB · 어림 ${(r.guess / 1024).toFixed(0).padStart(6)} KB (${err >= 0 ? '+' : ''}${err.toFixed(1)}%)`)
    }
  }
  await browser.close()
  console.log(`\n가장 큰 어긋남: ${Object.entries(worst).map(([f, w]) => `${f} ${w.toFixed(1)}% (한도 ${LIMIT[f]}%)`).join(' · ')}`)
  if (failed > 0) process.exitCode = 1
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
