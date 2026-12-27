// 한 장 그리기: 편집값 → 엔진 renderFull → 크기 맞추기(자르기 · 여백 · 줄이기)
import { outputSize, type Size } from '../core/geometry'
import type { EditParams, Renderer } from '../core/types'
import { resolveParams } from '../looks'
import { ctx2d, makeCanvas, type AnyCanvas } from './encode'
import type { ExportSettings } from './settings'
import { planRender, planSize, type RenderPlan, type SizePlan } from './size'

/** 한 번에 줄이는 가장 큰 배율(이보다 크면 반씩 나눠 줄인다) */
const STEP = 2

export const abortError = (): DOMException => new DOMException('aborted', 'AbortError')

export const isAbort = (err: unknown): boolean => err instanceof DOMException && err.name === 'AbortError'

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** 캔버스의 한 부분을 (dw × dh) 로 줄이거나 늘려 dst 의 (dx, dy) 에 그린다. 큰 축소는 반씩 */
export async function resampleInto(src: AnyCanvas, from: Rect, dst: AnyCanvas, dx: number, dy: number, dw: number, dh: number, signal?: AbortSignal): Promise<void> {
  let cur: AnyCanvas = src
  let rect = from
  while (rect.w / dw > STEP + 1e-6 || rect.h / dh > STEP + 1e-6) {
    if (signal?.aborted) throw abortError()
    const w = Math.max(dw, Math.ceil(rect.w / STEP))
    const h = Math.max(dh, Math.ceil(rect.h / STEP))
    const half = makeCanvas(w, h)
    const hc = ctx2d(half)
    hc.imageSmoothingEnabled = true
    hc.imageSmoothingQuality = 'high'
    hc.drawImage(cur, rect.x, rect.y, rect.w, rect.h, 0, 0, w, h)
    cur = half
    rect = { x: 0, y: 0, w, h }
    await tick()
  }
  const ctx = ctx2d(dst)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(cur, rect.x, rect.y, rect.w, rect.h, dx, dy, dw, dh)
}

/** 엔진 결과의 쓰는 부분을 파일 크기 캔버스의 그림 자리에 옮긴다 */
async function fitInto(src: AnyCanvas, r: RenderPlan, plan: SizePlan, padColor: string, signal?: AbortSignal): Promise<AnyCanvas> {
  const whole = !plan.padded && r.sx === 0 && r.sy === 0 && r.sw === src.width && r.sh === src.height && !r.resample
  if (whole && src.width === plan.width && src.height === plan.height) return src
  const out = makeCanvas(plan.width, plan.height)
  const ctx = ctx2d(out)
  if (plan.padded) {
    ctx.fillStyle = padColor
    ctx.fillRect(0, 0, plan.width, plan.height)
  }
  if (r.resample) await resampleInto(src, { x: r.sx, y: r.sy, w: r.sw, h: r.sh }, out, plan.dx, plan.dy, plan.drawW, plan.drawH, signal)
  else {
    // 화소 그대로
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(src, r.sx, r.sy, r.sw, r.sh, plan.dx, plan.dy, plan.drawW, plan.drawH)
  }
  return out
}

export interface RenderOneOptions {
  /** 이 긴 변 아래로 줄여 그린다(미리보기 · 크기 재기). 생략 = 진짜 크기 */
  previewEdge?: number
  onProgress?: (ratio: number) => void
  signal?: AbortSignal
}

export interface RenderOneResult {
  canvas: AnyCanvas
  /** 진짜 파일 크기 계획 */
  plan: SizePlan
  /** 이 캔버스가 진짜 크기의 몇 배인가(미리보기면 1 보다 작다) */
  ratio: number
}

/** 미리보기용으로 줄인 계획 */
function shrinkPlan(plan: SizePlan, f: number): SizePlan {
  const width = Math.max(1, Math.round(plan.width * f))
  const height = Math.max(1, Math.round(plan.height * f))
  const drawW = Math.max(1, Math.min(width, Math.round(plan.drawW * f)))
  const drawH = Math.max(1, Math.min(height, Math.round(plan.drawH * f)))
  return { ...plan, width, height, drawW, drawH, dx: Math.floor((width - drawW) / 2), dy: Math.floor((height - drawH) / 2), scale: plan.scale * f }
}

/**
 * 렌더러에 올라와 있는 그림을 그 편집값 · 설정으로 그린다.
 * params = editor().exportParams(docId)(꺼 둔 구역 반영, 진짜 자르기)
 */
export async function renderOne(
  renderer: Renderer,
  params: EditParams,
  source: Size & { linearSource: boolean },
  settings: ExportSettings,
  opts: RenderOneOptions = {},
): Promise<RenderOneResult> {
  const out = outputSize(params.geometry, source.width, source.height)
  const plan = planSize(out, settings)
  const f = opts.previewEdge ? Math.min(1, opts.previewEdge / Math.max(plan.width, plan.height)) : 1
  const target = f < 1 ? shrinkPlan(plan, f) : plan
  const r = planRender(out, target)
  const resolved = resolveParams(params, { linearSource: source.linearSource })
  const rendered = await renderer.renderFull(resolved, { maxEdge: r.maxEdge, onProgress: opts.onProgress, signal: opts.signal })
  if (opts.signal?.aborted) throw abortError()
  // 엔진이 계획과 다른 크기를 냈으면(한계에 걸림) 받은 크기에 맞춰 다시 줄인다
  const fixed: RenderPlan =
    rendered.width === r.width && rendered.height === r.height
      ? r
      : { ...r, width: rendered.width, height: rendered.height, sx: target.crop.x * rendered.width, sy: target.crop.y * rendered.height, sw: target.crop.w * rendered.width, sh: target.crop.h * rendered.height, resample: true }
  const canvas = await fitInto(rendered, fixed, target, settings.padColor, opts.signal)
  return { canvas, plan, ratio: f }
}
