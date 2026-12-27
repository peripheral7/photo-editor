// 그레인 화면 확인: 1600 · 1200 · 375 × 한 · 영 — 자동 · 필터 탭 아래 그레인 한 줄, 조정 탭 효과 구역
//   node tests/auto3/shots.cjs   → tests/out/auto3/ui-*.png
const path = require('node:path')
const L = require('../integrate2/lib.cjs')

const URL = process.env.AUTO3_URL || 'http://localhost:5341/'
const OUT = path.join(L.ROOT, 'tests', 'out', 'auto3')
const SIZES = [
  { name: '1600', width: 1600, height: 900 },
  { name: '1200', width: 1200, height: 800 },
  { name: '375', width: 375, height: 740, touch: true },
]

const fx = (page) => page.evaluate(() => ({ ...window.__editor.getState().current().params.effects, auto: window.__editor.getState().current().auto.concept }))
const tab = async (page, id) => {
  await page.evaluate((id) => window.__editor.getState().setTab(id), id)
  await page.waitForTimeout(500)
}

;(async () => {
  let allOk = true
  for (const size of SIZES)
    for (const lang of ['ko', 'en']) {
      const tag = `${size.name}-${lang}`
      const { browser, page, errors, outside } = await L.boot(URL, { width: size.width, height: size.height, lang, touch: !!size.touch })
      if (lang === 'en') {
        // 설정 저장 자리(hyeonsangsil.prefs)에 바로 넣고 다시 연다
        await page.evaluate(() => localStorage.setItem('hyeonsangsil.prefs', JSON.stringify({ lang: 'en' })))
        await page.reload()
        await page.waitForSelector('.empty', { timeout: 60000 })
      }
      const shot = (name) => page.screenshot({ path: path.join(OUT, `ui-${tag}-${name}.png`) })
      await L.openFiles(page, [L.FILES.scene])

      // ── 자동 탭: 컨셉을 걸고 그레인을 더한 뒤 컨셉 · 세기를 바꿔도 남는다 ──
      await tab(page, 'auto')
      L.check(`${tag} 자동 탭에 그레인 줄`, (await page.locator('.auto .grain-row .slider').count()) === 1)
      await page.locator('.auto-card', { hasText: lang === 'ko' ? '필름 느낌' : 'Film' }).first().click()
      await page.waitForTimeout(300)
      const film = await fx(page)
      L.check(`${tag} 필름 컨셉의 그레인이 줄에 보인다`, film.grain > 0 && (await page.locator('.auto .grain-row .slider-value').inputValue()) === String(film.grain), `grain ${film.grain}`)
      const num = page.locator('.auto .grain-row .slider-value')
      await num.fill('40')
      await num.press('Enter')
      await page.waitForTimeout(200)
      L.check(`${tag} 줄에서 그레인 40`, (await fx(page)).grain === 40)
      await page.locator('.auto-card', { hasText: lang === 'ko' ? '균형' : 'Balanced' }).first().click()
      await page.waitForTimeout(300)
      const bal = await fx(page)
      L.check(`${tag} 컨셉을 바꿔도 더한 그레인은 남는다`, bal.auto === 'balanced' && bal.grain === 40, JSON.stringify({ a: bal.auto, g: bal.grain }))
      const amount = page.locator('.auto-head .slider-range')
      await amount.focus()
      for (let i = 0; i < 5; i++) await amount.press('ArrowLeft')
      await page.waitForTimeout(300)
      const st = await page.evaluate(() => window.__editor.getState().current().auto.strength)
      L.check(`${tag} 세기를 바꿔도 남는다`, st < 100 && (await fx(page)).grain === 40, `세기 ${st}`)
      await page.locator('.grain-row').scrollIntoViewIfNeeded()
      await shot('1-auto')
      const lay1 = await L.layout(page)
      L.check(`${tag} 자동 탭 가로 넘침 · 잘린 글 없음`, lay1.scrollW <= lay1.clientW && lay1.clipped.length === 0, JSON.stringify(lay1))
      await page.locator('.auto-card[aria-pressed="true"]').first().click()
      await page.waitForTimeout(300)
      const off = await fx(page)
      L.check(`${tag} 자동을 풀어도 남는다`, off.auto === null && off.grain === 40, JSON.stringify({ a: off.auto, g: off.grain }))
      // 손대지 않은 그레인은 컨셉을 따라간다
      await page.evaluate(() => window.__editor.getState().setValue('effects.grain', 0, { commit: true }))
      await page.locator('.auto-card', { hasText: lang === 'ko' ? '필름 느낌' : 'Film' }).first().click()
      await page.waitForTimeout(200)
      const film2 = await fx(page)
      await page.locator('.auto-card', { hasText: lang === 'ko' ? '균형' : 'Balanced' }).first().click()
      await page.waitForTimeout(200)
      const bal2 = await fx(page)
      L.check(`${tag} 손대지 않으면 컨셉 값(필름 ${film2.grain} → 균형 ${bal2.grain})`, film2.grain > 0 && bal2.grain === 0)
      await page.evaluate(() => window.__editor.getState().applyAuto(null))

      // ── 필터 탭: 필터의 그레인 위에 더한다 ──
      await tab(page, 'looks')
      const look = await page.evaluate(async () => {
        const m = await import('/src/state/modules.ts')
        const l = m.LOOKS.find((x) => (x.patch.effects?.grain ?? 0) >= 20 && !x.patch.mono?.on)
        const ed = window.__editor.getState
        ed().setLook(l.id, 100)
        ed().setValue('effects.grain', 15, { commit: true })
        const d = ed().current()
        const r = m.resolveParams(ed().exportParams(), { linearSource: d.linearSource })
        return { id: l.id, own: l.patch.effects.grain, user: d.params.effects.grain, total: r.effects.grain }
      })
      await page.waitForTimeout(600)
      L.check(`${tag} 필터 그레인 ${look.own} + 내 값 ${look.user} = ${look.total}`, look.total === look.own + look.user)
      const note = (await page.locator('.looks .grain-row .panel-hint').textContent()) || ''
      L.check(`${tag} 필터 탭 그레인 줄 · 안내`, (await page.locator('.looks .grain-row .slider').count()) === 1 && note.includes(String(look.own)), note)
      await page.locator('.grain-row').scrollIntoViewIfNeeded()
      await shot('2-looks')
      const lay2 = await L.layout(page)
      L.check(`${tag} 필터 탭 가로 넘침 · 잘린 글 없음`, lay2.scrollW <= lay2.clientW && lay2.clipped.length === 0, JSON.stringify(lay2))
      await page.evaluate(() => {
        const ed = window.__editor.getState
        ed().setLook(null)
        ed().setValue('effects.grain', 0, { commit: true })
      })

      // ── 조정 탭 효과 구역: 양을 올리면 크기 · 거칠기 · 알갱이가 열린다 ──
      await tab(page, 'adjust')
      const sec = page.locator('.section', { has: page.locator('.section-title', { hasText: lang === 'ko' ? '효과' : 'Effects' }) }).last()
      await sec.scrollIntoViewIfNeeded()
      const rows0 = await sec.locator('.adj-group').first().locator('.slider').count()
      L.check(`${tag} 효과 구역이 펼쳐져 있고 그레인은 양 한 줄`, rows0 === 1, `줄 ${rows0}`)
      await shot('3-effects-off')
      const g = sec.locator('.adj-group').first().locator('.slider-value').first()
      await g.fill('35')
      await g.press('Enter')
      await page.waitForTimeout(300)
      const rows1 = await sec.locator('.adj-group').first().locator('.slider').count()
      L.check(`${tag} 양을 올리면 크기 · 거칠기 · 알갱이가 열린다`, rows1 === 3 && (await sec.locator('.adj-group').first().locator('.tab').count()) === 2, `줄 ${rows1}`)
      await sec.locator('.adj-group').first().locator('.tab', { hasText: lang === 'ko' ? '색' : 'Color' }).click()
      await page.waitForTimeout(300)
      L.check(`${tag} 색 알갱이 켜짐`, (await fx(page)).grainColor === true)
      await sec.locator('.adj-group').first().scrollIntoViewIfNeeded()
      await shot('4-effects-grain')
      const lay3 = await L.layout(page)
      L.check(`${tag} 조정 탭 가로 넘침 · 잘린 글 없음`, lay3.scrollW <= lay3.clientW && lay3.clipped.length === 0, JSON.stringify(lay3))
      // 흑백이면 색 알갱이는 못 고른다
      await page.evaluate(() => window.__editor.getState().setValue('mono.on', true, { commit: true }))
      await page.waitForTimeout(200)
      L.check(`${tag} 흑백 사진이면 색 알갱이 단추가 잠긴다`, await sec.locator('.adj-group').first().locator('.tab').nth(1).isDisabled())
      // 실행 취소로 색 알갱이 · 흑백이 되돌아간다
      await page.evaluate(() => { const ed = window.__editor.getState; ed().undo(); ed().undo() })
      L.check(`${tag} 실행 취소로 흑백 알갱이`, (await fx(page)).grainColor === false)

      if (errors.length || outside.length) allOk = false
      for (const e of errors.slice(0, 5)) console.log('  ERR', tag, e.slice(0, 200))
      await browser.close()
    }
  const ok = L.summary([]) && allOk
  process.exit(ok ? 0 : 1)
})()
