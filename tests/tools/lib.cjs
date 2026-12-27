// 자르기 · 부분 보정 · 흰색 고르기 확인 도우미(Playwright)
//   npx vite --config tests/tools/vite.config.ts &   →   node tests/tools/run.cjs [1600|1200|375] [scene|nef]
const path = require('node:path')
const fs = require('node:fs')
const L = require('../integrate/lib.cjs')

const ROOT = path.join(__dirname, '..', '..')
const OUT = path.join(ROOT, 'tests', 'out', 'tools')
const URL = process.env.TOOLS_URL || 'http://localhost:5227/'
const SIZES = { 1600: { width: 1600, height: 1000 }, 1200: { width: 1200, height: 800 }, 375: { width: 375, height: 760 } }
const FILES = { scene: path.join(L.ASSETS, 'scene.jpg'), nef: path.join(L.ASSETS, 'big', 'MCG_4583.NEF') }

async function start(width, fileKey) {
  fs.mkdirSync(OUT, { recursive: true })
  const ctx = await L.boot(URL, SIZES[width])
  const { page } = ctx
  await page.evaluate(async () => {
    const [g, cm, mm] = await Promise.all([import('/src/core/geometry.ts'), import('/src/ui/overlays/cropMath.ts'), import('/src/ui/overlays/maskMath.ts')])
    window.__geo = g
    window.__cm = cm
    window.__mm = mm
  })
  await L.openFiles(page, [FILES[fileKey]])
  const tag = `${fileKey}-${width}`
  const shot = async (name) => {
    const file = path.join(OUT, `${tag}-${name}.png`)
    await page.waitForTimeout(120)
    await page.screenshot({ path: file })
    return file
  }
  return { ...ctx, shot, tag }
}

/** 편집값 · 보기 상태 */
const snap = (page) =>
  page.evaluate(() => {
    const s = window.__editor.getState()
    const d = s.current()
    const g = d.params.geometry
    const o = window.__geo.orientedSize(g, d.width, d.height)
    return {
      tool: s.tool,
      tab: s.tab,
      flags: s.flags,
      activeMaskId: s.activeMaskId,
      view: s.view,
      scale: s.viewTransform().scale,
      geo: g,
      masks: d.params.masks,
      wb: d.params.wb,
      hi: d.historyIndex,
      hl: d.history.length,
      dirty: d.dirty,
      label: d.history[d.historyIndex].label.ko,
      src: { w: d.width, h: d.height },
      o,
      out: window.__geo.outputSize(g, d.width, d.height),
      inside: window.__geo.cropInside(g.crop, o.width, o.height, g.straighten, 1e-7),
      toasts: s.toasts.map((x) => x.text),
    }
  })

/** 요소의 화면 사각형(페이지 좌표) */
const rect = (page, sel) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2, r: r.right, b: r.bottom }
  }, sel)

/** 방향 잡은 그림 좌표 → 페이지 좌표(앱과 같은 식을 따로 계산: orientedToOutput + 보기 틀) */
const orientedToPage = (page, pts) =>
  page.evaluate((pts) => {
    const s = window.__editor.getState()
    const d = s.current()
    const g = s.displayGeometry()
    const vt = s.viewTransform()
    const out = s.outSize()
    const box = s.box
    const st = document.querySelector('.viewport').getBoundingClientRect()
    const k = vt.scale / box.dpr
    return pts.map((p) => {
      const uv = window.__geo.orientedToOutput(g, d.width, d.height, p)
      return { x: st.left + box.width / 2 + (uv.x - vt.cx) * out.width * k, y: st.top + box.height / 2 + (uv.y - vt.cy) * out.height * k }
    })
  }, pts)

/** 화면 캔버스의 화소(페이지 좌표). flags 를 주면 그 깃발로 그려 읽는다 */
const pixels = (page, pts, flags = null) =>
  page.evaluate(
    ({ pts, flags }) => {
      const s = window.__editor.getState()
      const r = s.getRenderer()
      r.setParams(s.resolved())
      r.setView(s.viewTransform())
      r.setFlags({ ...s.flags, ...(flags || {}) })
      r.renderNow()
      const c = document.createElement('canvas')
      c.width = r.canvas.width
      c.height = r.canvas.height
      const g = c.getContext('2d', { willReadFrequently: true })
      g.drawImage(r.canvas, 0, 0)
      const st = document.querySelector('.viewport').getBoundingClientRect()
      const dpr = s.box.dpr
      const res = pts.map((p) => {
        // 그 자리(화소 가운데 기준)를 네 화소에서 선형 보간
        const fx = (p.x - st.left) * dpr - 0.5
        const fy = (p.y - st.top) * dpr - 0.5
        const x = Math.floor(fx)
        const y = Math.floor(fy)
        if (x < 0 || y < 0 || x + 1 >= c.width || y + 1 >= c.height) return [0, 0, 0, 0]
        const d = g.getImageData(x, y, 2, 2).data
        const tx = fx - x
        const ty = fy - y
        const wts = [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty]
        const o = [0, 0, 0, 0]
        for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) o[k] += d[i * 4 + k] * wts[i]
        return o
      })
      r.setFlags(s.flags)
      r.requestRender()
      return res
    },
    { pts, flags },
  )

/** 마우스로 끌기. from · to = 페이지 좌표. hold 가 있으면 놓기 직전에 불러 준다 */
async function drag(page, from, to, { steps = 8, hold = null, keys = [] } = {}) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (const k of keys) await page.keyboard.down(k)
  for (let i = 1; i <= steps; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps)
  await page.waitForTimeout(60)
  let held = null
  if (hold) held = await hold()
  for (const k of keys) await page.keyboard.up(k)
  await page.mouse.up()
  await page.waitForTimeout(60)
  return held
}

module.exports = { ...L, OUT, start, snap, rect, orientedToPage, pixels, drag, FILES }
