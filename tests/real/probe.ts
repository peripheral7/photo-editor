import { decoder } from '../../src/decode'
import { createRenderer } from '../../src/engine'
import { resolveParams, applyPatch, LOOKS } from '../../src/looks'
import { analyze, autoAdjust, AUTO_CONCEPTS } from '../../src/auto'
import { defaultParams } from '../../src/core/defaults'
import { outputSize } from '../../src/core/geometry'
import type { DecodedImage, EditParams } from '../../src/core/types'

const w = window as unknown as Record<string, unknown>
const log: unknown[] = []
w.__log = log
const canvas = document.getElementById('c') as HTMLCanvasElement
const renderer = createRenderer(canvas)
let img: DecodedImage | null = null
let linear = false
let stats: ReturnType<typeof analyze> | null = null

const show = (p: EditParams): Promise<void> =>
  new Promise((res) => {
    const r = resolveParams(p, { linearSource: linear })
    renderer.setParams(r)
    const s = renderer.sourceSize()
    const o = outputSize(p.geometry, s.width, s.height)
    const scale = Math.min(canvas.width / o.width, canvas.height / o.height)
    renderer.setView({ width: canvas.width, height: canvas.height, scale, cx: 0.5, cy: 0.5 })
    renderer.onRendered(() => { renderer.onRendered(null); res() })
    renderer.requestRender()
  })

w.__open = async () => {
  const file = (document.getElementById('f') as HTMLInputElement).files![0]
  const t0 = performance.now()
  let tPrev = 0
  img = await decoder.decode(file, {
    onPreview: (p) => { tPrev = performance.now() - t0; log.push({ preview: [p.width, p.height, p.kind, p.previewOnly] }) },
    onProgress: (p) => log.push(p),
  })
  const tDec = performance.now() - t0
  linear = img.pixels.type === 'u16' && img.pixels.linear
  const t1 = performance.now()
  renderer.setImage(img)
  const tSet = performance.now() - t1
  const an = renderer.readAnalysis(256)
  stats = analyze(an, { meta: img.meta, linearSource: linear })
  await show(defaultParams())
  let mx = 0
  if (img.pixels.type === 'u16') { const d = img.pixels.data; for (let i = 0; i < d.length; i += 97) if (d[i] > mx) mx = d[i] }
  return { kind: img.kind, w: img.width, h: img.height, px: img.pixels.type, ch: (img.pixels as { channels?: number }).channels, linear, baseExposure: img.baseExposure, whiteLevel: img.whiteLevel, previewOnly: img.previewOnly, meta: img.meta, tPrev, tDec, tSet, maxU16: mx, caps: renderer.caps, hist: (() => { const h = renderer.readHistogram(); return { low: h.clipLow, high: h.clipHigh } })() }
}
w.__set = async (fn: string) => { const p = defaultParams(); new Function('p', fn)(p); await show(p); return true }
w.__auto = async (id: string) => { const patch = autoAdjust(stats!, id, { meta: img!.meta, linearSource: linear }); await show(applyPatch(defaultParams(), patch)); return patch }
w.__concepts = () => AUTO_CONCEPTS.map((c) => c.id)
w.__looks = () => LOOKS.map((l) => l.id)
w.__time = async (n: number) => { const p = defaultParams(); const t = performance.now(); for (let i = 0; i < n; i++) { p.light.exposure = (i % 10) / 10; await show(p) } return (performance.now() - t) / n }
w.__full = async () => { const t = performance.now(); const c = await renderer.renderFull(resolveParams(defaultParams(), { linearSource: linear })); return { w: c.width, h: c.height, ms: performance.now() - t } }
w.__ready = true
