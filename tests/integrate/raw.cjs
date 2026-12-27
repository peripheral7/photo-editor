// RAW · HEIC 통합 확인: 시험용 DNG · HEIC + 진짜 NEF(있을 때)
//   node tests/integrate/raw.cjs   (INT_URL, INT_NEF=경로)
const path = require('node:path')
const fs = require('node:fs')
const L = require('./lib.cjs')
const { check, f3 } = L
const URL = process.env.INT_URL || 'http://localhost:5195/'
const NEF = process.env.INT_NEF || path.join(L.ASSETS, 'big', 'MCG_4583.NEF')

;(async () => {
  const { browser, page, errors } = await L.boot(URL)
  const ed = (fn, arg) => page.evaluate(fn, arg)
  const set = (p, v) => ed(([p, v]) => window.__editor.getState().setValue(p, v, { commit: true }), [p, v])
  const reset = () => ed(() => window.__editor.getState().resetAll())
  try {
    // ── 시험용 DNG
    const seen = []
    await page.exposeFunction('__seen', (s) => seen.push(s))
    await ed(() => window.__editor.subscribe((s) => s.current()?.status, (st) => window.__seen(String(st))))
    await L.openFiles(page, [path.join(L.DEC, 'scene.dng')])
    let st = await L.state(page)
    check('scene.dng 열림(RAW 선형)', st.doc.status === 'ready' && st.doc.kind === 'raw' && st.doc.linear && !st.doc.previewOnly, `${st.doc.w}×${st.doc.h} 상태 ${seen.join('→')}`)
    check('미리보기 먼저', seen.includes('preview') && seen.indexOf('preview') < seen.lastIndexOf('ready'))
    const base = await ed(() => window.__editor.getState().resolved().base)
    check('기본 톤 standard', base === 'standard', base)
    const d0 = await L.thumbStats(page)
    const c0 = await L.canvasStats(page)
    check('DNG 화면에 그림', c0.cover > 0.2 && c0.std > 10, `평균 ${f3(c0.mean)} 표준편차 ${f3(c0.std)}`)
    await L.shot(page, '20-dng-open')
    const none = await L.thumbStats(page, 256, { profile: { base: 'none' } })
    check('기본 톤 none 과 다름', Math.abs(none.mean - d0.mean) > 1, `standard ${f3(d0.mean)} none ${f3(none.mean)}`)
    for (const c of ['balanced', 'vivid']) {
      await ed((id) => window.__editor.getState().applyAuto(id, 100, { commit: true }), c)
      const ts = await L.thumbStats(page)
      const p = (await L.state(page)).doc.params
      check(`DNG 자동(${c})`, ts.p50 > 60 && ts.p50 < 190 && ts.clipHi < 0.05, `노출 ${f3(p.light.exposure)} p50 ${f3(d0.p50)} → ${f3(ts.p50)} 넘침 ${f3(ts.clipHi)}`)
    }
    await reset()

    // ── RAW 저장본 잇기: 새로 고친 뒤 같은 파일 → 편집값이 이어지고 「원본」 칸은 RAW 처음 값
    await set('light.exposure', 0.3)
    await page.waitForTimeout(900)
    await page.reload()
    await page.waitForSelector('.empty')
    await L.inject(page)
    await L.openFiles(page, [path.join(L.DEC, 'scene.dng')])
    const res = await ed(() => {
      const d = window.__editor.getState().current()
      return { ev: d.params.light.exposure, n: d.history.length, first: d.history[0].params.detail, now: d.params.detail }
    })
    check('RAW 저장본 잇기', res.ev === 0.3 && res.n === 2 && res.first.colorNoise >= 25 && JSON.stringify(res.first) === JSON.stringify(res.now), JSON.stringify(res))
    await reset()

    // ── 하이라이트 여유
    await L.openFiles(page, [path.join(L.DEC, 'ramp.dng')])
    st = await L.state(page)
    check('ramp.dng 열림', st.doc.status === 'ready' && st.doc.linear, `${st.doc.w}×${st.doc.h}`)
    // 맨 윗줄(회색 계단)의 오른쪽 끝 30% — 장면 밝기 1.6 이상
    const rowStats = (mod) =>
      ed((mod) => {
        const s = window.__editor.getState()
        const d = s.current()
        const p = { ...s.exportParams(), ...(mod.root || {}), light: { ...s.exportParams().light, ...(mod.light || {}) } }
        const img = window.__editor.getState().getRenderer().renderThumb(window.__int.resolveParams(p, { linearSource: d.linearSource }), 512)
        const y = Math.floor(img.height / 6)
        const v = []
        for (let x = Math.floor(img.width * 0.55); x < img.width - 2; x++) v.push(img.data[(y * img.width + x) * 4 + 1])
        const uniq = new Set(v).size
        return { min: Math.min(...v), max: Math.max(...v), uniq, first: v[0], last: v[v.length - 1] }
      }, mod)
    const r0 = await rowStats({})
    const r1 = await rowStats({ light: { exposure: -2 } })
    const r2 = await rowStats({ light: { highlights: -100 } })
    check('기본: 밝은 쪽이 어깨에 담김', r0.max >= 235, JSON.stringify(r0))
    check('노출 −2: 날아간 듯한 곳에 계단이 돌아옴', r1.uniq >= r0.uniq + 8 && r1.last - r1.first > 25, JSON.stringify(r1))
    check('하이라이트 −100: 밝은 곳 내려감', r2.max < r0.max - 3 || r2.uniq > r0.uniq, JSON.stringify(r2))
    await L.contactSheet(page, '21-ramp-sheet', [{ label: '기본' }, { label: '노출 -1', patch: { light: { exposure: -1 } } }, { label: '노출 -2', patch: { light: { exposure: -2 } } }, { label: '하이라이트 -100', patch: { light: { highlights: -100 } } }, { label: 'none', base: 'none' }, { label: '노출 +1', patch: { light: { exposure: 1 } } }], { edge: 512, cols: 3 })

    // ── HEIC
    for (const f of ['scene.heic', 'rot.heic', 'ten.heic', 'hlg.heic']) {
      await L.openFiles(page, [path.join(L.DEC, f)])
      st = await L.state(page)
      const cs = await L.canvasStats(page)
      check(`${f} 열림`, st.doc.status === 'ready' && cs.cover > 0.1 && cs.std > 5, `${st.doc.kind} ${st.doc.w}×${st.doc.h} 선형 ${st.doc.linear} 평균 ${f3(cs.mean)}`)
      if (f === 'hlg.heic' || f === 'scene.heic') await L.shot(page, `22-${f.replace('.', '-')}`)
    }
    // 가짜 NEF → 내장 미리보기
    await L.openFiles(page, [path.join(L.DEC, 'fake.nef')])
    st = await L.state(page)
    check('깨진 NEF → 내장 미리보기로 열림 + 알림', st.doc.status === 'ready' && st.doc.previewOnly && st.toasts.length > 0, `${st.doc.w}×${st.doc.h} ${st.doc.meta && st.doc.meta.model}`)

    // ── 진짜 NEF
    if (fs.existsSync(NEF)) {
      const t0 = Date.now()
      let tPreview = 0
      await ed(() => {
        window.__pv = null
        const un = window.__editor.subscribe((s) => s.current()?.status, (v) => {
          if (v === 'preview' && !window.__pv) {
            window.__pv = performance.now()
            const s = window.__editor.getState()
            const r = s.getRenderer()
            const d = s.current()
            const img = r.renderThumb(window.__int.resolveParams(window.__int.defaultParams(), { linearSource: d.linearSource }), 256)
            let m = 0
            const lum = []
            for (let i = 0; i < img.data.length; i += 4) lum.push(0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2])
            lum.sort((a, b) => a - b)
            window.__pvStats = { mean: lum.reduce((a, b) => a + b, 0) / lum.length, p50: lum[lum.length >> 1], p95: lum[Math.floor(lum.length * 0.95)], p05: lum[Math.floor(lum.length * 0.05)] }
          }
        })
        window.__un = un
      })
      await L.openFiles(page, [NEF], { timeout: 180000 })
      const ms = Date.now() - t0
      st = await L.state(page)
      const m = st.doc.meta || {}
      check('NEF 열림(RAW 선형)', st.doc.status === 'ready' && st.doc.kind === 'raw' && st.doc.linear && !st.doc.previewOnly, `${st.doc.w}×${st.doc.h} ${ms}ms ${m.make} ${m.model} ISO ${m.iso} ${m.asShotKelvin}K`)
      const pv = await ed(() => window.__pvStats)
      const n0 = await L.thumbStats(page)
      const dec = await ed(() => {
        const s = window.__editor.getState()
        const st = s.current().stats
        return { keys: Object.keys(st).slice(0, 60) }
      })
      check('NEF 기본 모습이 카메라 미리보기와 비슷한 밝기', pv && Math.abs(pv.p50 - n0.p50) < 18, `미리보기 p05/p50/p95 ${pv && [pv.p05, pv.p50, pv.p95].map(f3)} RAW ${[n0.p05, n0.p50, n0.p95].map(f3)}`)
      await L.shot(page, '30-nef-open')
      const frame = await ed(() => {
        const s = window.__editor.getState()
        const r = s.getRenderer()
        const ts = []
        for (let i = 0; i < 8; i++) {
          const p = structuredClone(s.exportParams())
          p.light.exposure = (i % 4) * 0.2
          const t = performance.now()
          r.setParams(window.__int.resolveParams(p, { linearSource: true }))
          r.renderNow()
          if (r.finish) r.finish()
          ts.push(performance.now() - t)
        }
        r.setParams(s.resolved())
        ts.sort((a, b) => a - b)
        return ts[ts.length >> 1]
      })
      console.log(`     NEF 프레임 중앙값 ${f3(frame)}ms (소프트웨어 GL)`)
      const sheet = [
        { label: '기본' },
        { label: '노출 -2', patch: { light: { exposure: -2 } } },
        { label: '노출 +2', patch: { light: { exposure: 2 } } },
        { label: '하이라이트 -100', patch: { light: { highlights: -100 } } },
        { label: '섀도 +100', patch: { light: { shadows: 100 } } },
        { label: '따뜻 +50', patch: { wb: { temp: 50 } } },
        { label: '차갑 -50', patch: { wb: { temp: -50 } } },
        { label: '디헤이즈 +60', patch: { presence: { dehaze: 60 } } },
        { label: '명료도 +60', patch: { presence: { clarity: 60 } } },
        { label: '생동감 +60', patch: { presence: { vibrance: 60 } } },
        { label: '대비 +50', patch: { light: { contrast: 50 } } },
        { label: 'none 톤', base: 'none' },
      ]
      await L.contactSheet(page, '31-nef-edits', sheet, { edge: 420, cols: 4 })
      const concepts = await ed(() => window.__int.AUTO_CONCEPTS.map((c) => ({ id: c.id, name: c.name.ko })))
      await L.contactSheet(page, '32-nef-auto', [{ label: '원본' }, ...concepts.map((c) => ({ label: c.name, auto: c.id }))], { edge: 420, cols: 5 })
      for (const c of concepts) {
        const r = await ed((id) => {
          const s = window.__editor.getState()
          const d = s.current()
          const I = window.__int
          const patch = I.autoAdjust(d.stats, id, { strength: 100, meta: d.meta ?? undefined, linearSource: d.linearSource })
          const pred = I.predict ? I.predict(d.stats, patch) : null
          return { light: patch.light, wb: patch.wb, pred }
        }, c.id)
        const ts = await L.thumbStats(page, 256, null)
        void ts
        const got = await ed((id) => {
          const s = window.__editor.getState()
          const d = s.current()
          const I = window.__int
          const p = I.applyPatch(I.defaultParams(), I.autoAdjust(d.stats, id, { strength: 100, meta: d.meta ?? undefined, linearSource: d.linearSource }))
          const img = s.getRenderer().renderThumb(I.resolveParams(p, { linearSource: d.linearSource }), 256)
          const lum = []
          for (let i = 0; i < img.data.length; i += 4) lum.push((0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2]) / 255)
          lum.sort((a, b) => a - b)
          return { p05: lum[Math.floor(lum.length * 0.05)], p50: lum[lum.length >> 1], p95: lum[Math.floor(lum.length * 0.95)] }
        }, c.id)
        console.log(`     자동 ${c.id.padEnd(10)} 노출 ${f3(r.light.exposure)} 대비 ${r.light.contrast} HL ${r.light.highlights} SH ${r.light.shadows} W ${r.light.whites} B ${r.light.blacks} WB ${r.wb.temp}/${r.wb.tint} | 엔진 p05/p50/p95 ${f3(got.p05)} ${f3(got.p50)} ${f3(got.p95)} | 모델 ${r.pred ? `${f3(r.pred.p05)} ${f3(r.pred.p50)} ${f3(r.pred.p95)}` : '-'}`)
      }
      console.log('     NEF 기본 p05/p50/p95', f3(n0.p05 / 255), f3(n0.p50 / 255), f3(n0.p95 / 255), '통계 키', dec.keys.join(','))
      const looks = await ed(() => window.__int.LOOKS.map((l) => ({ id: l.id, name: l.name.ko })))
      await L.contactSheet(page, '33-nef-looks', [{ label: '원본' }, ...looks.map((l) => ({ label: l.name, look: l.id }))], { edge: 300, cols: 7 })
      // RAW 처음 값: 세부(선명 · 노이즈 줄이기)가 들어가 있고, 바뀜 점은 없고, 처음으로 가도 그대로
      const base = await ed(() => {
        const s = window.__editor.getState()
        const d = s.current()
        const first = d.history[0].params.detail
        s.setValue('detail.sharpen', 80, { commit: true })
        const changed = s.isChanged(['detail'])
        s.resetAll()
        const after = s.current().params.detail
        return { first, pristine: JSON.stringify(first) === JSON.stringify(after), changed, dot: s.isChanged(['detail']), white: d.stats.whiteLevel }
      })
      check('RAW 처음 값(세부) · 처음으로', base.first.colorNoise >= 25 && base.first.sharpen > 0 && base.pristine && base.changed && !base.dot, JSON.stringify(base.first))
      check('분석에 whiteLevel 전달', base.white > 1.5, f3(base.white))
      // 흰색 고르기: 회색 돌벽을 눌러 무채색으로
      const wb = await ed(() => {
        const s = window.__editor.getState()
        const r = s.getRenderer()
        const d = s.current()
        const I = window.__int
        const u = 0.5
        const v = 0.45
        const src = r.sampleSource(u, v)
        const wb = I.solveWb(src)
        const p = { ...s.exportParams(), wb }
        const img = r.renderThumb(I.resolveParams(p, { linearSource: d.linearSource }), 256)
        const x = Math.round(u * img.width)
        const y = Math.round(v * img.height)
        let R = 0
        let G = 0
        let B = 0
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++) {
            const i = ((y + dy) * img.width + x + dx) * 4
            R += img.data[i]
            G += img.data[i + 1]
            B += img.data[i + 2]
          }
        return { src, wb, rg: R / G, bg: B / G }
      })
      check('흰색 고르기 → 그 자리가 무채색', Math.abs(wb.rg - 1) < 0.04 && Math.abs(wb.bg - 1) < 0.04, `원본 ${wb.src.map(f3)} → temp ${f3(wb.wb.temp)} tint ${f3(wb.wb.tint)} R/G ${f3(wb.rg)} B/G ${f3(wb.bg)}`)
      // 100% 화면
      await ed(() => window.__editor.getState().zoomTo(1))
      await L.shot(page, '34-nef-100', '.viewport')
      await set('light.shadows', 100)
      await L.shot(page, '35-nef-100-shadows', '.viewport')
      await reset()
      await ed(() => window.__editor.getState().fitView())
    } else console.log('     NEF 없음 — 건너뜀', NEF)

    // 텍스처 한계를 넘는 큰 RAW: 워커에서 줄여 받는다
    const BIG = path.join(L.ASSETS, 'big', 'big.dng')
    if (fs.existsSync(BIG)) {
      await ed(() => {
        window.__long = 0
        window.__po = new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long = Math.max(window.__long, e.duration) })
        window.__po.observe({ entryTypes: ['longtask'] })
      })
      const t0 = Date.now()
      await L.openFiles(page, [BIG], { timeout: 240000 })
      st = await L.state(page)
      const info = await ed(() => ({ max: window.__editor.getState().getRenderer().caps.maxTextureSize, long: window.__long }))
      await ed(() => window.__po.disconnect())
      check('큰 RAW(8256×5504) 열림 — 워커에서 텍스처 한계로 줄임', st.doc.status === 'ready' && st.doc.linear && Math.max(st.doc.w, st.doc.h) <= info.max, `${st.doc.w}×${st.doc.h} (한계 ${info.max}) ${Date.now() - t0}ms 화면 스레드 가장 긴 멈춤 ${f3(info.long)}ms`)
      const cb = await L.canvasStats(page)
      check('큰 RAW 화면에 그림', cb.cover > 0.2 && cb.std > 5, `평균 ${f3(cb.mean)}`)
      await ed(() => window.__editor.getState().closeDoc(window.__editor.getState().currentId))
    }

    // 필터 접촉 인화(JPG)
    await L.openFiles(page, [path.join(L.ASSETS, 'scene.jpg')])
    const jd = await ed(() => window.__editor.getState().current().history[0].params.detail)
    check('JPG 처음 값은 세부 0', jd.sharpen === 0 && jd.colorNoise === 0 && jd.noise === 0)
    const looks = await ed(() => window.__int.LOOKS.map((l) => ({ id: l.id, name: l.name.ko })))
    await L.contactSheet(page, '40-jpg-looks', [{ label: '원본' }, ...looks.map((l) => ({ label: l.name, look: l.id }))], { edge: 300, cols: 7 })
    const concepts = await ed(() => window.__int.AUTO_CONCEPTS.map((c) => ({ id: c.id, name: c.name.ko })))
    await L.contactSheet(page, '41-jpg-auto', [{ label: '원본' }, ...concepts.map((c) => ({ label: c.name, auto: c.id }))], { edge: 420, cols: 5 })
  } catch (e) {
    check('흐름 중단', false, String(e && e.stack ? e.stack : e).slice(0, 800))
  }
  const ok = L.summary(errors)
  await browser.close()
  process.exit(ok ? 0 : 1)
})()
