// 그레인 확인: 흑백/색 알갱이 · 타일 이음매 · 확대율과 자르기에 따른 알갱이 크기
//   python3 로 tests/out/auto3/flat.png(회색 4200×2800)을 먼저 만든다 → node tests/auto3/grain.cjs
const path = require('node:path')
const fs = require('node:fs')
const L = require('../integrate2/lib.cjs')

const URL = process.env.AUTO3_URL || 'http://localhost:5341/'
const OUT = path.join(L.ROOT, 'tests', 'out', 'auto3')

;(async () => {
  const { browser, page, errors } = await L.boot(URL, { width: 1600, height: 1000 })
  await L.openFiles(page, [path.join(OUT, 'flat.png')])

  // 1) 흑백 · 색 알갱이 — 100% 그림에서 밝기 · 색 차 노이즈
  const kinds = await page.evaluate(async () => {
    const m = await import('/src/state/modules.ts')
    const ed = window.__editor.getState
    const d = ed().current()
    const rr = ed().getRenderer()
    const stat = (patch) => {
      const p = structuredClone(ed().exportParams())
      Object.assign(p.effects, patch.effects || {})
      if (patch.mono) p.mono.on = true
      const im = rr.renderThumb(m.resolveParams(p, { linearSource: d.linearSource }), 4200)
      const a = im.data
      let n = 0, sy = 0, syy = 0, sc = 0, scc = 0
      for (let y = 1000; y < 1400; y++)
        for (let x = 1800; x < 2400; x++) {
          const i = (y * im.width + x) * 4
          const Y = 0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2]
          const C = a[i] - a[i + 1]
          n++; sy += Y; syy += Y * Y; sc += C; scc += C * C
        }
      return { w: im.width, lumaStd: +Math.sqrt(syy / n - (sy / n) ** 2).toFixed(2), chromaStd: +Math.sqrt(scc / n - (sc / n) ** 2).toFixed(2), mean: +(sy / n).toFixed(2) }
    }
    return {
      none: stat({}),
      mono: stat({ effects: { grain: 60 } }),
      color: stat({ effects: { grain: 60, grainColor: true } }),
      colorOnBw: stat({ effects: { grain: 60, grainColor: true }, mono: true }),
    }
  })
  console.log('알갱이', JSON.stringify(kinds))
  L.check('흑백 알갱이: 색 차 노이즈 없음(디더 수준)', kinds.mono.chromaStd < 0.8, `색차 ${kinds.mono.chromaStd}`)
  L.check('색 알갱이: 색 차 노이즈가 생긴다', kinds.color.chromaStd > kinds.mono.chromaStd + 3, `색차 ${kinds.color.chromaStd}`)
  L.check('색 알갱이의 밝기 노이즈는 흑백의 0.6~1.2배', kinds.color.lumaStd > kinds.mono.lumaStd * 0.6 && kinds.color.lumaStd < kinds.mono.lumaStd * 1.2, `${kinds.color.lumaStd} / ${kinds.mono.lumaStd}`)
  L.check('평균 밝기는 그대로', Math.abs(kinds.mono.mean - kinds.none.mean) < 0.5 && Math.abs(kinds.color.mean - kinds.none.mean) < 0.5, `${kinds.none.mean} ${kinds.mono.mean} ${kinds.color.mean}`)
  L.check('흑백 사진에서는 색 알갱이가 흑백으로', kinds.colorOnBw.chromaStd < 0.8, `색차 ${kinds.colorOnBw.chromaStd}`)

  // 2) 타일 이음매 — 이웃 줄 차이가 어디서도 튀지 않는다
  for (const color of [false, true]) {
    const seam = await page.evaluate(async (color) => {
      const m = await import('/src/state/modules.ts')
      const ed = window.__editor.getState
      const d = ed().current()
      const p = structuredClone(ed().exportParams())
      Object.assign(p.effects, { grain: 70, grainSize: 80, grainRough: 50, grainColor: color })
      let tiles = 0
      const c = await ed().getRenderer().renderFull(m.resolveParams(p, { linearSource: d.linearSource }), { onProgress: () => tiles++ })
      const W = c.width, H = c.height
      const a = c.getContext('2d').getImageData(0, 0, W, H).data
      const dx = new Float64Array(W - 1), dy = new Float64Array(H - 1)
      for (let y = 0; y < H; y += 2) for (let x = 0; x < W - 1; x++) dx[x] += Math.abs(a[(y * W + x) * 4 + 1] - a[(y * W + x + 1) * 4 + 1])
      for (let y = 0; y < H - 1; y++) for (let x = 0; x < W; x += 2) dy[y] += Math.abs(a[(y * W + x) * 4 + 1] - a[((y + 1) * W + x) * 4 + 1])
      const rate = (v) => { const s = Array.from(v).sort((p, q) => p - q); const med = s[s.length >> 1]; let mx = 0, at = 0; for (let i = 0; i < v.length; i++) if (v[i] > mx) { mx = v[i]; at = i } return { ratio: +(mx / med).toFixed(3), at } }
      return { W, H, tiles, x: rate(dx), y: rate(dy) }
    }, color)
    console.log('이음매', color ? '색' : '흑백', JSON.stringify(seam))
    L.check(`타일 이음매(${color ? '색' : '흑백'}): 여러 타일 · 줄 차이 최대/중앙 < 1.2`, seam.tiles > 1 && seam.x.ratio < 1.2 && seam.y.ratio < 1.2, `타일 ${seam.tiles}, 가로 ${seam.x.ratio}@${seam.x.at}, 세로 ${seam.y.ratio}@${seam.y.at}`)
  }

  // 3) 확대율 · 자르기 — 화면을 찍어 알갱이 크기를 잰다(tests/auto3/grain_corr.py)
  const snap = async (name, zoom, size, crop) => {
    await page.evaluate(({ zoom, size, crop }) => {
      const ed = window.__editor.getState
      ed().update((p) => ({ ...p, effects: { ...p.effects, grain: 70, grainSize: size, grainRough: 0, grainColor: false }, geometry: { ...p.geometry, crop: crop || { x: 0, y: 0, w: 1, h: 1 } } }))
      ed().zoomTo(zoom)
    }, { zoom, size, crop })
    await page.waitForTimeout(900)
    const box = await page.locator('.viewport-canvas').boundingBox()
    const cx = Math.round(box.x + box.width / 2), cy = Math.round(box.y + box.height / 2)
    await page.screenshot({ path: path.join(OUT, `grain-${name}.png`), clip: { x: cx - 256, y: cy - 256, width: 512, height: 512 } })
    return page.evaluate(() => window.__editor.getState().viewTransform().scale)
  }
  // 크기 100 = 모든 겹이 2화소보다 커서 확대율에 정확히 비례. 크기 60 은 100% 에서 잔 겹이 2화소 바닥에 걸린다
  const CROP = { x: 0.3, y: 0.3, w: 0.4, h: 0.4 }
  const scales = {
    's100-z100': await snap('s100-z100', 1, 100),
    's100-z200': await snap('s100-z200', 2, 100),
    's100-z50': await snap('s100-z50', 0.5, 100),
    's100-crop': await snap('s100-crop', 1, 100, CROP),
    's60-z100': await snap('s60-z100', 1, 60),
    's60-z200': await snap('s60-z200', 2, 60),
    's60-crop': await snap('s60-crop', 1, 60, CROP),
  }
  console.log('확대율', JSON.stringify(scales))
  fs.writeFileSync(path.join(OUT, 'grain-scales.json'), JSON.stringify(scales))

  const ok = L.summary(errors)
  await browser.close()
  process.exit(ok ? 0 : 1)
})()
