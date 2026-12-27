// 가리기 확인 도우미(Playwright)
const path = require('node:path')
const fs = require('node:fs')
process.env.TOOLS_URL = process.env.REDACT_URL || 'http://localhost:5331/'
const T = require('../tools/lib.cjs')
const OUT = path.join(T.ROOT, 'tests', 'out', 'redact')
fs.mkdirSync(OUT, { recursive: true })

/** 가리기 모듈을 window.__rd 로 */
const inject = (page) =>
  page.evaluate(async () => {
    const [s, r, st] = await Promise.all([import('/src/redact/session.ts'), import('/src/export/render.ts'), import('/src/export/settings.ts')])
    window.__rd = { ...s, renderOne: r.renderOne, dropRenderCache: r.dropRenderCache, DEFAULT_SETTINGS: st.DEFAULT_SETTINGS }
  })

const openRedact = async (page) => {
  await page.locator('#panel-tab-mask').click()
  await page.locator('.mask-sub .tab', { hasText: /가리기|Cover/ }).click()
  await page.waitForTimeout(100)
}

const settled = (page, timeout = 180000) =>
  page.evaluate(
    async () => {
      await new Promise((r) => setTimeout(r, 50))
      await window.__rd.redactSettled()
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    },
    null,
    { timeout },
  )

/**
 * 내보내기 길(renderOne, 원본 크기)로 그려 window.__shots[name] 에 둔다. 걸린 시간(ms)
 */
const exportShot = (page, name) =>
  page.evaluate(async (name) => {
    const s = window.__editor.getState()
    const d = s.current()
    const t0 = performance.now()
    window.__rd.dropRenderCache()
    const res = await window.__rd.renderOne(s.getRenderer(), s.exportParams(d.id), { width: d.width, height: d.height, linearSource: d.linearSource }, { ...window.__rd.DEFAULT_SETTINGS, format: 'png' })
    const c = res.canvas
    const k = document.createElement('canvas')
    k.width = c.width
    k.height = c.height
    k.getContext('2d').drawImage(c, 0, 0)
    window.__shots = window.__shots || {}
    window.__shots[name] = k
    return { ms: performance.now() - t0, w: c.width, h: c.height }
  }, name)

/** 두 결과의 차이: box(결과 0..1 네모) 안 평균 차 · 밖(pad 화소 띄움)에서 다른 화소 수 */
const diffShots = (page, a, b, box, pad = 0) =>
  page.evaluate(
    ({ a, b, box, pad }) => {
      const A = window.__shots[a]
      const B = window.__shots[b]
      const w = A.width
      const h = A.height
      const da = A.getContext('2d').getImageData(0, 0, w, h).data
      const db = B.getContext('2d').getImageData(0, 0, w, h).data
      const x0 = Math.floor(box.x * w)
      const y0 = Math.floor(box.y * h)
      const x1 = Math.ceil((box.x + box.w) * w)
      const y1 = Math.ceil((box.y + box.h) * h)
      let inSum = 0
      let inN = 0
      let inSame = 0
      let outDiff = 0
      let outMax = 0
      let far = 0
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4
          const d = Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2])
          if (x >= x0 && x < x1 && y >= y0 && y < y1) {
            inSum += d / 3
            inN++
            if (d === 0) inSame++
          } else if (x < x0 - pad || x >= x1 + pad || y < y0 - pad || y >= y1 + pad) {
            if (d > 0) {
              outDiff++
              if (d > outMax) outMax = d
              const reach = Math.max(x0 - pad - x, x - (x1 + pad - 1), y0 - pad - y, y - (y1 + pad - 1))
              if (reach > far) far = reach
            }
          }
        }
      return { w, h, inMean: +(inSum / inN).toFixed(2), inSame: +(inSame / inN).toFixed(4), outDiff, outMax, far }
    },
    { a, b, box, pad },
  )

/** 결과의 한 부분을 PNG 로(결과 0..1 네모, 둘레 margin 배) */
const saveCrop = async (page, name, box, file, margin = 1.5, minSide = 0) => {
  const url = await page.evaluate(
    ({ name, box, margin, minSide }) => {
      const C = window.__shots[name]
      const bw = Math.max(box.w * C.width, minSide)
      const bh = Math.max(box.h * C.height, minSide)
      const cx = (box.x + box.w / 2) * C.width
      const cy = (box.y + box.h / 2) * C.height
      const w = Math.min(C.width, Math.round(bw * (1 + 2 * margin)))
      const h = Math.min(C.height, Math.round(bh * (1 + 2 * margin)))
      const x = Math.max(0, Math.min(C.width - w, Math.round(cx - w / 2)))
      const y = Math.max(0, Math.min(C.height - h, Math.round(cy - h / 2)))
      const k = document.createElement('canvas')
      k.width = w
      k.height = h
      k.getContext('2d').drawImage(C, x, y, w, h, 0, 0, w, h)
      return k.toDataURL('image/png')
    },
    { name, box, margin, minSide },
  )
  fs.writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'))
  return file
}

const state = (page) =>
  page.evaluate(() => {
    const s = window.__editor.getState()
    const d = s.current()
    return { redact: d.params.redact, hi: d.historyIndex, label: d.history[d.historyIndex].label.ko, rd: window.__rd.useRedact.getState(), toasts: s.toasts.map((x) => x.text) }
  })

/** 결과 화소 전체의 합(같은 그림인지 보기) */
const hashShot = (page, name) =>
  page.evaluate((name) => {
    const C = window.__shots[name]
    const d = C.getContext('2d').getImageData(0, 0, C.width, C.height).data
    let h = 2166136261
    for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i], 16777619)
    return `${C.width}x${C.height}:${h >>> 0}`
  }, name)

module.exports = { T, OUT, inject, openRedact, settled, exportShot, diffShots, saveCrop, state, hashShot }
