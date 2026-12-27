// 자동 반듯하게 실사진 확인 — 파일을 풀어 작은 그림에서 선을 찾고, 찾은 선 · 건 결과를 JPEG 으로 돌려준다(화소는 tests/out/upright 에만 남긴다)
import { detectSegments, estimateUpright, solveGuides, uprightAmount } from '../../src/auto'
import type { GuideLine, UprightSolve } from '../../src/auto'
import { defaultParams } from '../../src/core/defaults'
import { orientedSize, shrinkCrop } from '../../src/core/geometry'
import type { DecodedImage, EditParams, Geometry } from '../../src/core/types'
import { decoder } from '../../src/decode'
import { createRenderer } from '../../src/engine'
import { resolveParams } from '../../src/looks'

const w = window as unknown as Record<string, unknown>
const renderer = createRenderer(document.getElementById('c') as HTMLCanvasElement)
let img: DecodedImage | null = null
let linear = false

w.__open = async () => {
  const file = (document.getElementById('f') as HTMLInputElement).files![0]
  img = await decoder.decode(file)
  linear = img.pixels.type === 'u16' && img.pixels.linear
  renderer.setImage(img)
  const maybe = renderer as unknown as { whenReady?: () => Promise<void> }
  if (maybe.whenReady) await maybe.whenReady()
  return { width: img.width, height: img.height, linear }
}

/** 화면 쪽이 쓸 길 그대로: 기울임 · 원근 · 틀만 걷어 낸 편집값으로 작은 그림 */
function small(edge: number, exposure: number, geo?: Partial<Geometry>): ImageData {
  if (!img) throw new Error('그림 없음')
  const p: EditParams = defaultParams()
  p.light.exposure = exposure
  const g: Geometry = { ...p.geometry, straighten: 0, vertical: 0, horizontal: 0, crop: { x: 0, y: 0, w: 1, h: 1 }, ...geo }
  if (geo) {
    const o = orientedSize(g, img.width, img.height)
    g.crop = shrinkCrop({ x: 0, y: 0, w: 1, h: 1 }, o.width, o.height, g)
  }
  p.geometry = g
  return renderer.renderThumb(resolveParams(p, { linearSource: linear }), edge)
}

const toUrl = (im: ImageData, draw?: (ctx: CanvasRenderingContext2D, k: number) => void, scale = 1): string => {
  const src = document.createElement('canvas')
  src.width = im.width
  src.height = im.height
  ;(src.getContext('2d') as CanvasRenderingContext2D).putImageData(im, 0, 0)
  const c = document.createElement('canvas')
  c.width = Math.round(im.width * scale)
  c.height = Math.round(im.height * scale)
  const ctx = c.getContext('2d') as CanvasRenderingContext2D
  ctx.drawImage(src, 0, 0, c.width, c.height)
  draw?.(ctx, scale)
  return c.toDataURL('image/jpeg', 0.86)
}

interface Job {
  edge?: number
  exposure?: number
  guides?: GuideLine[]
}

w.__run = (job: Job) => {
  if (!img) throw new Error('그림 없음')
  const im = small(job.edge ?? 640, job.exposure ?? 0)
  const input = { width: im.width, height: im.height, data: im.data, channels: 4 as const }
  const times: number[] = []
  let s: UprightSolve = estimateUpright(input)
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now()
    s = estimateUpright(input)
    times.push(performance.now() - t0)
  }
  times.sort((a, b) => a - b)
  const o = orientedSize(defaultParams().geometry, img.width, img.height)
  const g = job.guides ? solveGuides(job.guides, { width: o.width, height: o.height }) : null
  const all = detectSegments(input).segments
  const K = 2
  const lines = toUrl(
    im,
    (ctx, k) => {
      const seg = (l: { x0: number; y0: number; x1: number; y1: number }, color: string, width: number): void => {
        ctx.strokeStyle = color
        ctx.lineWidth = width
        ctx.beginPath()
        ctx.moveTo(l.x0 * im.width * k, l.y0 * im.height * k)
        ctx.lineTo(l.x1 * im.width * k, l.y1 * im.height * k)
        ctx.stroke()
      }
      for (const l of all) seg(l, '#ff5fd0', 1)
      for (const l of s.used?.lines ?? []) seg(l, l.kind === 'v' ? '#ffd23c' : '#4fe0ff', 2)
      for (const l of job.guides ?? []) seg(l, '#ffffff', 2)
    },
    K,
  )
  const round = (v: { straighten: number; vertical: number; horizontal: number }): Record<string, number> => ({
    straighten: Math.round(v.straighten * 100) / 100,
    vertical: Math.round(v.vertical * 100) / 100,
    horizontal: Math.round(v.horizontal * 100) / 100,
  })
  const auto = uprightAmount(s, 'auto')
  const level = uprightAmount(s, 'level')
  const out: Record<string, unknown> = {
    size: [im.width, im.height],
    ok: s.ok,
    reason: s.reason,
    full: round(s),
    auto: round(auto),
    level: round(level),
    lines: s.lines,
    segments: all.length,
    ms: Math.round(times[2] * 10) / 10,
    linesUrl: lines,
    beforeUrl: toUrl(small(900, job.exposure ?? 0)),
  }
  if (s.ok) {
    out.autoUrl = toUrl(small(900, job.exposure ?? 0, auto))
    out.fullUrl = toUrl(small(900, job.exposure ?? 0, s))
  }
  if (g) {
    out.guides = { ok: g.ok, full: round(g), amount: round(uprightAmount(g, 'guides')), auto: round(uprightAmount(g, 'auto')) }
    out.guidesUrl = toUrl(small(900, job.exposure ?? 0, uprightAmount(g, 'guides')))
  }
  return out
}
w.__ready = true
