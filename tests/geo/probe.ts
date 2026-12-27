// 원근 실사진 확인 — 파일을 풀어 기하 값을 걸고 줄여 그린 JPEG 을 돌려준다(화소는 tests/out/geo 에만 남긴다)
import { defaultParams } from '../../src/core/defaults'
import { imageQuad, orientedSize, orientedToOutput, outputSize, rotatedBounds, shrinkCrop } from '../../src/core/geometry'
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

interface Job {
  straighten: number
  vertical: number
  horizontal?: number
  rotate90?: 0 | 1 | 2 | 3
  /** 'frame' = 전체 틀에서 중심 · 비율을 지키며 줄인 틀, 'view' = 그림 전체(자르기 화면) */
  crop: 'frame' | 'view'
  exposure?: number
  maxEdge?: number
  /** 방향 잡은 그림 좌표의 기준선(0..1) — 결과 위에 그어 본다 */
  lines?: [number, number, number, number][]
}

w.__render = async (job: Job) => {
  if (!img) throw new Error('그림 없음')
  const p: EditParams = defaultParams()
  p.light.exposure = job.exposure ?? 0
  const g: Geometry = { ...p.geometry, rotate90: job.rotate90 ?? 0, straighten: job.straighten, vertical: job.vertical, horizontal: job.horizontal ?? 0 }
  const o = orientedSize(g, img.width, img.height)
  g.crop = job.crop === 'view' ? rotatedBounds(o.width, o.height, g) : shrinkCrop({ x: 0, y: 0, w: 1, h: 1 }, o.width, o.height, g)
  p.geometry = g
  const t0 = performance.now()
  const canvas = await renderer.renderFull(resolveParams(p, { linearSource: linear }), { maxEdge: job.maxEdge ?? 1800 })
  const ms = performance.now() - t0
  const flat = document.createElement('canvas')
  flat.width = canvas.width
  flat.height = canvas.height
  const ctx = flat.getContext('2d') as CanvasRenderingContext2D
  ctx.fillStyle = '#3a3a3e'
  ctx.fillRect(0, 0, flat.width, flat.height)
  ctx.drawImage(canvas as HTMLCanvasElement, 0, 0)
  const leans: number[] = []
  if (job.lines) {
    const out = outputSize(g, img.width, img.height)
    ctx.lineWidth = Math.max(2, flat.width / 500)
    for (const [x0, y0, x1, y1] of job.lines) {
      const a = orientedToOutput(g, img.width, img.height, { x: x0, y: y0 })
      const b = orientedToOutput(g, img.width, img.height, { x: x1, y: y1 })
      const dx = (b.x - a.x) * out.width
      const dy = (b.y - a.y) * out.height
      // 세로선은 세로축에서, 가로선은 가로축에서 벗어난 각(도)
      const vertical = Math.abs(dy) > Math.abs(dx)
      leans.push(Math.round(((vertical ? Math.atan(dx / dy) : Math.atan(dy / dx)) * 180 * 100) / Math.PI) / 100)
      ctx.strokeStyle = vertical ? '#ffd23c' : '#4fe0ff'
      ctx.beginPath()
      // 선을 양쪽으로 늘여 긋는다
      const ex = (b.x - a.x) * 1.5
      const ey = (b.y - a.y) * 1.5
      ctx.moveTo((a.x - ex) * flat.width, (a.y - ey) * flat.height)
      ctx.lineTo((b.x + ex) * flat.width, (b.y + ey) * flat.height)
      ctx.stroke()
    }
  }
  return {
    url: flat.toDataURL('image/jpeg', 0.88),
    width: flat.width,
    height: flat.height,
    ms: Math.round(ms),
    crop: g.crop,
    out: outputSize(g, img.width, img.height),
    quad: imageQuad(o.width, o.height, g).map((q) => [Math.round(q.x * 1000) / 1000, Math.round(q.y * 1000) / 1000]),
    leans,
  }
}
w.__ready = true
