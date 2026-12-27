// 「모델로 메우기」 확인 · 실측: 받기(진행률 · 취소) → 저장 → 세션 → 추론, 탭 메모리
//   REDACT_MODEL=…/lama_fp32.onnx VITE_LAMA_URL=/__lama/lama_fp32.onnx node node_modules/.bin/vite --config tests/redact/vite.config.ts
//   node tests/redact/model.cjs [scene|6] [gpu]        (격리 머리글 측정은 REDACT_COI=1 로 띄운 서버에 REDACT_URL 을 맞춘다)
const path = require('node:path')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { chromium } = require('playwright')
const { T, OUT, inject, openRedact, settled, exportShot, diffShots, saveCrop, state } = require('./lib.cjs')
const L = require('../integrate/lib.cjs')

const URL = process.env.REDACT_URL || 'http://localhost:5331/'
const which = process.argv[2] || 'scene'
const gpu = process.argv.includes('gpu')
const MARK = `--redact-measure=${process.pid}`
const BOX = { x: 0.655, y: 0.845, w: 0.1, h: 0.105 }
// 실사진 6.NEF: boxes.json(2000 너비 기준) 5 · 10 · 12번
const BOXES = JSON.parse(fs.readFileSync(process.env.REDACT_BOXES || 'tests/assets/big/boxes.json', 'utf8'))

/** 이 브라우저의 프로세스들: 가장 큰 렌더러 RSS · 전체 합(MB) */
function rss() {
  const rows = execFileSync('ps', ['-eo', 'pid=,ppid=,rss=,args='], { encoding: 'utf8', maxBuffer: 1 << 26 })
    .split('\n')
    .map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(l))
    .filter(Boolean)
    .map((m) => ({ pid: +m[1], ppid: +m[2], rss: +m[3], args: m[4] }))
  const root = rows.find((r) => r.args.includes(MARK) && !r.args.includes('--type='))
  if (!root) return { renderer: 0, total: 0 }
  const mine = new Set([root.pid])
  for (let grew = true; grew; ) {
    grew = false
    for (const r of rows)
      if (!mine.has(r.pid) && mine.has(r.ppid)) {
        mine.add(r.pid)
        grew = true
      }
  }
  const list = rows.filter((r) => mine.has(r.pid))
  return { renderer: Math.max(0, ...list.filter((r) => r.args.includes('--type=renderer')).map((r) => r.rss)) / 1024, total: list.reduce((a, r) => a + r.rss, 0) / 1024 }
}

;(async () => {
  const args = [MARK]
  if (gpu) args.push('--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader')
  const browser = await chromium.launch({ args })
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } })
  const page = await ctx.newPage()
  const errors = []
  const modelReqs = []
  page.on('console', (m) => (m.type() === 'error' || /모델|가리기/.test(m.text())) && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push('PAGEERR ' + String(e)))
  page.on('request', (r) => r.url().includes('lama') && modelReqs.push(r.url()))
  ctx.on('request', (r) => r.url().includes('lama') && !modelReqs.includes(r.url() + '#w') && modelReqs.push(r.url() + '#w'))
  let peak = { renderer: 0, total: 0 }
  let base = { renderer: 0, total: 0 }
  const timer = setInterval(() => {
    const m = rss()
    peak = { renderer: Math.max(peak.renderer, m.renderer), total: Math.max(peak.total, m.total) }
  }, 250)
  const out = { which, url: URL }
  try {
    await page.goto(URL)
    await page.waitForSelector('.empty, .viewport', { timeout: 30000 })
    await page.waitForTimeout(1500)
    await page.goto(URL)
    await page.waitForSelector('.empty')
    out.isolated = await page.evaluate(() => self.crossOriginIsolated)
    out.cores = await page.evaluate(() => navigator.hardwareConcurrency)
    out.webgpu = await page.evaluate(async () => !!navigator.gpu && !!(await navigator.gpu.requestAdapter().catch(() => null)))
    const file = which === 'scene' ? T.FILES.scene : path.join(T.ASSETS, 'big', 'set', `${which}.NEF`)
    await L.openFiles(page, [file])
    await inject(page)
    await page.evaluate(async () => {
      for (const k of await caches.keys()) await caches.delete(k)
    })
    await exportShot(page, 'base')
    await openRedact(page)
    const size = await page.evaluate(() => {
      const d = window.__editor.getState().current()
      return { w: d.width, h: d.height }
    })
    out.image = `${size.w}×${size.h}`
    const boxes = which === 'scene' ? [BOX] : [5, 10, 12].map((n) => BOXES.find((b) => b.n === n).box).map((b) => ({ x: b[0] / 2000, y: b[1] / (2000 * size.h / size.w), w: (b[2] - b[0]) / 2000, h: (b[3] - b[1]) / (2000 * size.h / size.w) }))
    // 표시는 「표시만」 상태에서 — 화면에 원본이 그대로 보인다
    await page.evaluate((boxes) => {
      for (const b of boxes) window.__rd.redact.add(b)
      window.__rd.redact.setActive(null)
    }, boxes)
    await settled(page)
    await exportShot(page, 'fill')
    base = rss()
    out.rssBeforeMB = Math.round(base.renderer)
    // 모델 고르기 → 안내 + 「모델 받기」 → 받는 중 취소 → 모델 없는 메우기
    await page.locator('.redact-panel .tab', { hasText: '모델' }).click()
    await page.waitForSelector('.redact-model .btn')
    await page.screenshot({ path: path.join(OUT, `${which}-model-ask.png`) })
    L.check('모델을 고르기만 해서는 받지 않는다', modelReqs.length === 0, `요청 ${modelReqs.length}`)
    await page.locator('.redact-model .btn').click()
    await page.waitForSelector('.redact-model-row .btn', { timeout: 20000 })
    await page.screenshot({ path: path.join(OUT, `${which}-model-progress.png`) })
    const prog = await page.locator('.redact-model .panel-hint').first().innerText()
    await page.locator('.redact-model-row .btn').click()
    await page.waitForFunction(() => window.__rd.useRedact.getState().model.state !== 'loading', null, { timeout: 20000 })
    let st = await state(page)
    L.check('받는 중 진행률 · 취소', /MB/.test(prog) && st.rd.model.state === 'none' && st.toasts.some((x) => x.includes('멈췄어요')), `${prog} → ${st.rd.model.state} · ${st.toasts.slice(-1)[0]}`)
    // 다시 받기 → 준비
    const t0 = Date.now()
    await page.locator('.redact-model .btn').click()
    await page.waitForFunction(() => ['ready', 'error', 'none'].includes(window.__rd.useRedact.getState().model.state), null, { timeout: 600000 })
    st = await state(page)
    out.backend = st.rd.model.backend
    out.threads = st.rd.model.threads
    out.downloadMs = Math.round(st.rd.timing.downloadMs)
    out.sessionMs = Math.round(st.rd.timing.sessionMs)
    L.check('모델 준비', st.rd.model.state === 'ready', `${st.rd.model.state} · ${Date.now() - t0}ms · ${out.backend} · 스레드 ${out.threads}`)
    out.rssSessionMB = Math.round(peak.renderer)
    // 방식을 모델로 바꾼다(전부)
    const infer = []
    for (let i = 0; i < boxes.length; i++) {
      await page.evaluate((i) => {
        const d = window.__editor.getState().current()
        window.__rd.redact.update(d.params.redact[i].id, { mode: 'model' }, { commit: true })
      }, i)
      const t1 = Date.now()
      await settled(page, 600000)
      st = await state(page)
      infer.push({ totalMs: Date.now() - t1, inferMs: Math.round(st.rd.timing.inferMs) })
    }
    out.infer = infer
    out.rssPeakMB = Math.round(peak.renderer)
    out.rssTotalPeakMB = Math.round(peak.total)
    out.jsHeapMB = await page.evaluate(() => (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null))
    await page.screenshot({ path: path.join(OUT, `${which}-model-ready.png`) })
    const t = await exportShot(page, 'model')
    out.exportMs = Math.round(t.ms)
    out.exportSize = `${t.w}×${t.h}`
    st = await state(page)
    out.wide = st.rd.wide
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i]
      const dm = await diffShots(page, 'base', 'model', b, 600)
      const df = await diffShots(page, 'base', 'fill', b, 600)
      L.check(`네모 ${i + 1}: 모델 결과가 들어갔다`, dm.inMean > 0.5 && dm.inSame < 0.5, `모델 안 평균 차 ${dm.inMean}(그대로 ${dm.inSame}) · 메우기 ${df.inMean}(그대로 ${df.inSame})`)
      const tag = which === 'scene' ? 'scene' : `${which}-box${[5, 10, 12][i]}`
      for (const name of ['base', 'fill', 'model']) await saveCrop(page, name, b, path.join(OUT, `${tag}-${name}.png`), 1.0, which === 'scene' ? 0 : 160)
    }
    if (which !== 'scene') {
      // 세 네모를 다 가린 뒤 그 밖(넉넉히 띄움)이 그대로인지: 네모마다 밖을 보면 다른 네모가 걸리므로 전체에서 바뀐 화소가 네모 둘레 안에만 있는지 센다
      const far = await page.evaluate((boxes) => {
        const A = window.__shots.base
        const B = window.__shots.model
        const w = A.width
        const h = A.height
        const da = A.getContext('2d').getImageData(0, 0, w, h).data
        const db = B.getContext('2d').getImageData(0, 0, w, h).data
        let outside = 0
        let changed = 0
        const pad = 500
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            const i = (y * w + x) * 4
            if (da[i] === db[i] && da[i + 1] === db[i + 1] && da[i + 2] === db[i + 2]) continue
            changed++
            if (!boxes.some((b) => x >= b.x * w - pad && x < (b.x + b.w) * w + pad && y >= b.y * h - pad && y < (b.y + b.h) * h + pad)) outside++
          }
        return { changed, outside, total: w * h }
      }, boxes)
      L.check('가린 곳 둘레 밖은 화소가 그대로', far.outside === 0, `바뀐 화소 ${far.changed} / ${far.total} · 둘레 밖 ${far.outside}`)
    }
    // 새로 고침 → 받아 둔 모델을 다시 받지 않는다
    const before = modelReqs.length
    await page.waitForTimeout(1200)
    await page.reload()
    await page.waitForSelector('.empty, .viewport')
    await L.openFiles(page, [file])
    await inject(page)
    await page.waitForFunction(() => ['ready', 'error'].includes(window.__rd.useRedact.getState().model.state), null, { timeout: 300000 })
    st = await state(page)
    out.reopenSessionMs = Math.round(st.rd.timing.sessionMs)
    out.reopenFromCacheMs = Math.round(st.rd.timing.downloadMs)
    L.check('다시 열면 받아 둔 모델을 쓴다(내려받기 없음)', st.rd.model.state === 'ready' && st.rd.timing.cached && modelReqs.length === before, `요청 ${modelReqs.length - before} · 저장본 읽기 ${out.reopenFromCacheMs}ms · 세션 ${out.reopenSessionMs}ms`)
    L.check('콘솔 오류 없음', errors.filter((e) => !/WebGPU 로 못 열어/.test(e)).length === 0, errors.slice(0, 4).join(' | '))
  } catch (err) {
    L.check('흐름 끝까지', false, String(err && err.stack ? err.stack.split('\n').slice(0, 4).join(' ') : err))
    console.log(errors.slice(0, 6).join('\n'))
  } finally {
    clearInterval(timer)
    await browser.close()
  }
  console.log(JSON.stringify(out, null, 1))
  fs.writeFileSync(path.join(OUT, `measure-${which}${out.isolated ? '-coi' : ''}${gpu ? '-gpu' : ''}.json`), JSON.stringify(out, null, 1))
  process.exit(L.results.some((r) => !r.ok) ? 1 : 0)
})()
