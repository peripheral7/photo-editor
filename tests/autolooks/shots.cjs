// 자동 · 필터 탭과 히스토그램 확인: 1600 · 1200 · 375 에서 눌러 보고 찍는다.
//   npx vite --config tests/autolooks/vite.config.ts &
//   node tests/autolooks/shots.cjs            (주소를 바꾸려면 AUTOLOOKS_URL=…, 사진은 AUTOLOOKS_PHOTO=…)
// 결과: tests/out/autolooks/*.png + 수치(JSON)
const path = require('node:path')
const fs = require('node:fs')
const { chromium } = require('playwright')

const URL = process.env.AUTOLOOKS_URL || 'http://localhost:5247/'
const OUT = path.join(__dirname, '..', 'out', 'autolooks')
const PHOTO = process.env.AUTOLOOKS_PHOTO || path.join(__dirname, '..', 'assets', 'scene.jpg')
const OUT_TAG = process.env.AUTOLOOKS_TAG ? `${process.env.AUTOLOOKS_TAG}-` : ''
const SIZES = [
  { name: '1600', width: 1600, height: 900 },
  { name: '1200', width: 1200, height: 800 },
  { name: '375', width: 375, height: 740, mobile: true },
]
const ONLY = process.env.AUTOLOOKS_SIZE

// 작은 3D LUT(.cube): 따뜻하게 기울인 2칸짜리
const CUBE = ['TITLE "warm"', 'LUT_3D_SIZE 2', '0 0 0', '1 0.1 0', '0 0.9 0', '1 1 0', '0 0 0.8', '1 0.1 0.8', '0 0.9 0.8', '1 1 0.85'].join('\n')

// 「열기」 단추 → 파일 고르는 창으로 연다(큰 RAW 도 그대로)
async function openPhoto(page) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('.topbar-open')])
  await chooser.setFiles(PHOTO)
}

async function run() {
  fs.mkdirSync(OUT, { recursive: true })
  const browser = await chromium.launch()
  const report = []
  const warm = await browser.newPage()
  await warm.goto(URL)
  await warm.waitForFunction(() => window.__editor, null, { timeout: 90000 })
  await warm.waitForTimeout(2500)
  await warm.close()
  for (const size of SIZES) {
    if (ONLY && ONLY !== size.name) continue
    const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, deviceScaleFactor: size.mobile ? 2 : 1, hasTouch: !!size.mobile, isMobile: !!size.mobile })
    const page = await ctx.newPage()
    const errors = []
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    page.on('pageerror', (e) => errors.push(String(e)))
    const shot = (name) => page.screenshot({ path: path.join(OUT, `${OUT_TAG}${size.name}-${name}.png`) })
    const info = { size: size.name }

    await page.goto(URL)
    await page.waitForSelector('.empty', { timeout: 90000 })
    await openPhoto(page)
    await page.waitForFunction(
      () => {
        const s = window.__editor.getState()
        return s.shownId !== null && s.shownId === s.currentId && s.current()?.status === 'ready' && s.current()?.stats
      },
      null,
      { timeout: 120000 },
    )
    // 미리보기 그리기 횟수 · 시간 세기
    await page.evaluate(() => {
      const r = window.__ed().getRenderer()
      const orig = r.renderThumb.bind(r)
      window.__thumbs = { n: 0, ms: 0, max: 0 }
      r.renderThumb = (p, e) => {
        const t0 = performance.now()
        const out = orig(p, e)
        const dt = performance.now() - t0
        window.__thumbs.n++
        window.__thumbs.ms += dt
        window.__thumbs.max = Math.max(window.__thumbs.max, dt)
        return out
      }
    })
    const thumbs = () => page.evaluate(() => ({ ...window.__thumbs }))
    const drawn = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].map((c) => c.hasAttribute('data-drawn')), sel)
    await page.waitForTimeout(700)

    // ───── 자동 ─────
    await shot('1-auto')
    info.autoCards = await page.locator('.auto-card').count()
    info.autoDrawn = (await drawn('.auto-card .preview')).filter(Boolean).length
    info.suggested = await page.evaluate(() => document.querySelector('.auto-card-tag')?.closest('.auto-card')?.querySelector('.auto-card-name')?.textContent ?? null)
    await page.locator('.auto-card').nth(1).click()
    await page.waitForTimeout(500)
    info.autoApplied = await page.evaluate(() => window.__ed().current().auto)
    info.autoApplied.before = Object.keys(info.autoApplied.before).length
    await shot('2-auto-on')

    // 세기를 끄는 중에는 미리보기를 미룬다
    const before = await thumbs()
    const t0 = Date.now()
    for (let v = 100; v >= 40; v -= 4) {
      await page.evaluate((x) => window.__ed().applyAuto(window.__ed().current().auto.concept, x, { commit: false }), v)
      await page.waitForTimeout(30)
    }
    const during = await thumbs()
    info.dragThumbs = { ms: Date.now() - t0, drawnWhileDragging: during.n - before.n }
    await page.evaluate(() => window.__ed().commit('자동 세기'))
    await page.waitForTimeout(600)
    const after = await thumbs()
    info.dragThumbs.drawnAfter = after.n - during.n
    info.autoStrength = await page.evaluate(() => window.__ed().current().auto.strength)

    // 다시 누르면 풀린다
    await page.locator('.auto-card[aria-pressed="true"]').click()
    await page.waitForTimeout(300)
    info.autoOff = await page.evaluate(() => {
      const d = window.__ed().current()
      return { concept: d.auto.concept, exposure: d.params.light.exposure, contrast: d.params.light.contrast }
    })
    await page.getByRole('button', { name: /밝기만 자동/ }).click()
    await page.waitForTimeout(200)
    info.toneOnly = await page.evaluate(() => window.__ed().current().params.light)
    await page.evaluate(() => window.__ed().undo())

    // ───── 필터 ─────
    await page.evaluate(() => window.__ed().setTab('looks'))
    await page.waitForTimeout(600)
    await shot('3-looks')
    info.lookTiles = await page.locator('.look-tile').count()
    info.lookDrawn = (await drawn('.look-tile .preview')).filter(Boolean).length
    info.groupTabs = await page.locator('.looks-groups .tab').count()
    info.gridScroll = await page.evaluate(() => {
      const g = document.querySelector('.look-grid')
      const body = document.querySelector('.panel-body')
      return { gridW: g.clientWidth, gridScrollW: g.scrollWidth, gridH: g.clientHeight, bodyH: body.clientHeight, bodyScrollH: body.scrollHeight, tabsScrollW: document.querySelector('.looks-groups').scrollWidth, tabsW: document.querySelector('.looks-groups').clientWidth }
    })

    // 마우스를 올리면 큰 화면에 잠깐(누르기 전)
    if (!size.mobile) {
      // 보기 창을 찍어 견준다(WebGL 캔버스는 밖에서 읽을 수 없다)
      const grab = async () => require('node:crypto').createHash('sha1').update(await page.locator('.viewport').screenshot()).digest('hex')
      await page.getByRole('tab', { name: '흑백' }).click()
      await page.waitForTimeout(500)
      const plain = await grab()
      await page.locator('.look-tile').nth(2).locator('.look-pick').hover()
      await page.waitForTimeout(500)
      const peek = await grab()
      await shot('4-looks-hover')
      const idDuring = await page.evaluate(() => window.__ed().current().params.look.id)
      await page.mouse.move(400, 300)
      await page.waitForTimeout(400)
      const back = await grab()
      info.peek = { changed: peek !== plain, restored: back === plain, lookIdWhileHover: idDuring }
    }

    // 누르면 바로, 세기, 별, 최근
    await page.getByRole('tab', { name: '필름' }).click()
    await page.waitForTimeout(400)
    await page.locator('.look-tile').nth(2).locator('.look-pick').click()
    await page.waitForTimeout(400)
    info.lookOn = await page.evaluate(() => window.__ed().current().params.look)
    const n1 = (await thumbs()).n
    for (let v = 100; v >= 50; v -= 5) {
      await page.evaluate((x) => window.__ed().setValue('look.strength', x), v)
      await page.waitForTimeout(30)
    }
    await page.evaluate(() => window.__ed().commit('세기'))
    await page.waitForTimeout(500)
    info.lookStrengthThumbs = (await thumbs()).n - n1
    await page.locator('.look-tile').nth(2).locator('.look-star').click()
    await page.evaluate(() => window.__thumbs && document.querySelectorAll('.look-star')[3].click())
    await page.waitForTimeout(200)
    await shot('5-looks-on')
    await page.getByRole('tab', { name: '즐겨찾기' }).click()
    await page.waitForTimeout(400)
    info.favTiles = (await page.locator('.look-tile').count()) - 1
    await shot('6-looks-fav')
    await page.getByRole('tab', { name: '최근' }).click()
    await page.waitForTimeout(400)
    info.recentTiles = (await page.locator('.look-tile').count()) - 1
    info.stored = await page.evaluate(() => localStorage.getItem('hyeonsangsil.looks'))

    // LUT
    await page.evaluate(async (text) => {
      const s = window.__ed()
      const lut = await s.addLutFile(new File([text], 'warm.cube'))
      s.setValue('lut.id', lut.id, { commit: true, label: lut.name })
    }, CUBE)
    await page.waitForTimeout(500)
    await page.evaluate(() => {
      const b = document.querySelector('.panel-body')
      b.scrollTop = b.scrollHeight
    })
    await page.waitForTimeout(300)
    await shot('7-looks-lut')
    info.lut = await page.evaluate(() => ({ list: document.querySelectorAll('.look-luts .panel-list-item').length, id: !!window.__ed().current().params.lut.id }))
    await page.locator('.look-luts .icon-btn').first().click()
    await page.waitForTimeout(300)
    info.lutRemoved = await page.evaluate(() => ({ luts: window.__ed().luts.length, id: window.__ed().current().params.lut.id }))

    // ───── 자동 탭: 필터 · 자르기가 그대로 ─────
    await page.evaluate(() => {
      const s = window.__ed()
      s.setValue('geometry.crop', { x: 0.1, y: 0.1, w: 0.6, h: 0.8 }, { commit: true })
      s.setTab('auto')
    })
    await page.waitForTimeout(700)
    await page.locator('.auto-card').nth(3).click()
    await page.waitForTimeout(600)
    info.kept = await page.evaluate(() => {
      const p = window.__ed().current().params
      return { text: document.querySelector('.auto-kept')?.textContent ?? null, look: p.look.id, crop: p.geometry.crop.w }
    })
    await shot('8-auto-kept')

    // ───── 히스토그램 ─────
    if (!size.mobile) {
      await page.evaluate(() => {
        window.__ed().setValue('light.exposure', 3, { commit: true })
        window.__ed().setValue('light.whites', 100, { commit: true })
      })
      await page.waitForTimeout(700)
      info.histo = await page.evaluate(() => {
        const h = window.__editor.getState().histogram
        return { clipHigh: h.clipHigh, clipLow: h.clipLow, hot: [...document.querySelectorAll('.histo-clip')].map((b) => b.hasAttribute('data-hot')) }
      })
      await page.locator('.histo-clip[data-side="high"]').click()
      await page.waitForTimeout(400)
      info.histo.clipWarn = await page.evaluate(() => window.__editor.getState().flags.clipWarn)
      await shot('9-histo-clip')
      await page.locator('.panel-top').screenshot({ path: path.join(OUT, `${OUT_TAG}${size.name}-9-histo-only.png`) })
      await page.locator('.histo-clip[data-side="low"]').click()
      info.histo.clipWarnOff = await page.evaluate(() => !window.__editor.getState().flags.clipWarn)
    }
    info.thumbs = await thumbs()
    // ───── 영어 ─────
    await page.evaluate(() => {
      const s = window.__ed()
      s.resetAll()
      s.setFlags({ clipWarn: false })
      localStorage.setItem('hyeonsangsil.prefs', JSON.stringify({ lang: 'en' }))
    })
    await page.reload()
    await page.waitForSelector('.empty', { timeout: 90000 })
    await openPhoto(page)
    await page.waitForFunction(() => window.__ed().current()?.stats, null, { timeout: 120000 })
    await page.waitForTimeout(900)
    await shot('10-en-auto')
    await page.evaluate(() => window.__ed().setTab('looks'))
    await page.waitForTimeout(700)
    await shot('11-en-looks')
    info.enTabsOverflow = await page.evaluate(() => [...document.querySelectorAll('.looks-groups .tab')].filter((el) => el.scrollWidth > el.clientWidth).length)
    await page.evaluate(() => localStorage.setItem('hyeonsangsil.prefs', JSON.stringify({ lang: 'ko' })))
    info.overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    info.errors = errors
    report.push(info)
    await ctx.close()
  }
  await browser.close()
  console.log(JSON.stringify(report, null, 1))
  if (report.some((r) => r.errors.length > 0)) process.exitCode = 1
}

run().catch((e) => {
  console.error(e)
  process.exit(1)
})
