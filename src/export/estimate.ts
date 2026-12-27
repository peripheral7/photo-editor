// 미리보기 + 예상 용량. 작은 결과는 진짜 크기로 그려 재고,
// 큰 결과는 진짜 배율로 그린 띠 몇 줄을 인코딩해 화소당 바이트로 어림한다(줄여 그리면 노이즈 · 세부가 사라져 작게 나온다)
import { outputSize, type Size } from '../core/geometry'
import type { EditParams, Renderer } from '../core/types'
import { resolveParams } from '../looks'
import { encodeCanvas, makeCanvas, type AnyCanvas } from './encode'
import { abortError, renderOne, resampleInto } from './render'
import type { ExportSettings } from './settings'
import { planRender, planSize, type SizePlan } from './size'

/** 이 넓이(화소)까지는 진짜 크기로 그려 잰다. 띠를 모두 더한 넓이이기도 하다 */
export const EXACT_PIXELS = 2.2e6
/** 큰 결과의 미리보기 긴 변 */
export const PREVIEW_EDGE = 800
/** 띠 수 — 짧은 변을 따라 고르게 놓는다 */
export const STRIPS = 4
/** 띠 두께 단위(JPEG 블록) */
const BLOCK = 16

export interface Draft {
  /** 미리보기 그림 */
  canvas: AnyCanvas
  plan: SizePlan
  /** 진짜 배율의 띠들. 미리보기가 진짜 크기면 null */
  strips: AnyCanvas[] | null
}

export interface StripPlan {
  /** 띠가 가로로 긴가(결과 그림의 긴 변을 그대로 둔다 → 그레인 알갱이 크기가 같다) */
  horizontal: boolean
  /** 띠마다: 결과 그림에서의 자리(0..1, 짧은 변 쪽) */
  starts: number[]
  /** 띠 두께(0..1) */
  thickness: number
}

/** 띠를 어디에 얼마나 두껍게 놓을지(순수 계산). rendered = 엔진이 그 배율로 내는 전체 크기 */
export function planStrips(rendered: Size, plan: SizePlan, budget = EXACT_PIXELS, count = STRIPS): StripPlan {
  const horizontal = rendered.width >= rendered.height
  const long = horizontal ? rendered.width : rendered.height
  const short = horizontal ? rendered.height : rendered.width
  const cropLong = horizontal ? plan.crop.w : plan.crop.h
  const cropShort = horizontal ? plan.crop.h : plan.crop.w
  const cropStart = horizontal ? plan.crop.y : plan.crop.x
  const usedLong = Math.max(1, long * cropLong)
  const usedShort = Math.max(1, short * cropShort)
  const each = Math.max(BLOCK, Math.round(budget / count / usedLong / BLOCK) * BLOCK)
  const px = Math.min(each, Math.max(1, Math.floor(usedShort / count)))
  const thickness = px / short
  const starts = Array.from({ length: count }, (_, i) => cropStart + (cropShort * (i + 0.5)) / count - thickness / 2)
  return { horizontal, starts, thickness }
}

/** 진짜 배율로 띠만 그린다(자르기 틀을 띠로 좁혀 renderFull) → 파일에 들어갈 화소 그대로 */
async function renderStrips(renderer: Renderer, params: EditParams, source: Size & { linearSource: boolean }, plan: SizePlan, signal?: AbortSignal): Promise<AnyCanvas[]> {
  const out = outputSize(params.geometry, source.width, source.height)
  const r = planRender(out, plan)
  // 그린 뒤 2D 에서 줄이거나 늘리는 배율(30% 미만 · 확대)
  const post = Math.max(plan.drawW / (plan.crop.w * r.width), plan.drawH / (plan.crop.h * r.height))
  // 줄인 뒤에도 띠 넓이가 남게 그만큼 넓게 그린다
  const sp = planStrips({ width: r.width, height: r.height }, plan, EXACT_PIXELS / Math.min(1, post) ** 2)
  const g = params.geometry
  const strips: AnyCanvas[] = []
  for (const start of sp.starts) {
    if (signal?.aborted) throw abortError()
    const crop = sp.horizontal
      ? { x: g.crop.x, w: g.crop.w, y: g.crop.y + g.crop.h * start, h: g.crop.h * sp.thickness }
      : { y: g.crop.y, h: g.crop.h, x: g.crop.x + g.crop.w * start, w: g.crop.w * sp.thickness }
    const resolved = resolveParams({ ...params, geometry: { ...g, crop } }, { linearSource: source.linearSource })
    const c = await renderer.renderFull(resolved, { maxEdge: r.maxEdge, signal })
    // 채우기에서 잘려 나갈 양 끝은 뺀다
    const from = sp.horizontal ? { x: plan.crop.x * c.width, y: 0, w: plan.crop.w * c.width, h: c.height } : { x: 0, y: plan.crop.y * c.height, w: c.width, h: plan.crop.h * c.height }
    const dw = Math.max(1, Math.round(from.w * post))
    const dh = Math.max(1, Math.round(from.h * post))
    if (Math.abs(post - 1) < 1e-3 && from.w === c.width && from.h === c.height) strips.push(c)
    else {
      const fit = makeCanvas(dw, dh)
      await resampleInto(c, from, fit, 0, 0, dw, dh, signal)
      strips.push(fit)
    }
  }
  return strips
}

/** 미리보기 · 용량 재기에 쓸 그림(형식 · 품질과 무관) */
export async function renderDraft(renderer: Renderer, params: EditParams, source: Size & { linearSource: boolean }, settings: ExportSettings, signal?: AbortSignal, cacheKey?: string): Promise<Draft> {
  const plan = planSize(outputSize(params.geometry, source.width, source.height), settings)
  if (plan.width * plan.height <= EXACT_PIXELS) {
    const { canvas } = await renderOne(renderer, params, source, settings, { signal, cacheKey })
    return { canvas, plan, strips: null }
  }
  const { canvas } = await renderOne(renderer, params, source, settings, { previewEdge: PREVIEW_EDGE, signal })
  const strips = await renderStrips(renderer, params, source, plan, signal)
  return { canvas, plan, strips }
}

export interface Estimate {
  bytes: number
  /** 진짜 크기로 잰 값인가 */
  exact: boolean
  /** 미리보기로 쓸 인코딩 결과 */
  blob: Blob
}

/**
 * 띠들의 바이트 → 그림 전체 바이트(화소 수 비례).
 * header = 파일마다 붙는 머리 크기 — 띠마다 빼고 마지막에 한 번 더한다
 */
export function scaleBytes(stripBytes: number, stripPixels: number, imagePixels: number, strips = 1, header = 0): number {
  if (stripPixels <= 0) return 0
  return Math.round((Math.max(0, stripBytes - strips * header) / stripPixels) * imagePixels + header)
}

const headers = new Map<string, Promise<number>>()

/** 그 형식 · 품질의 파일 머리 크기(아주 작은 그림을 인코딩해 잰다) */
function headerBytes(settings: Pick<ExportSettings, 'format' | 'quality'>): Promise<number> {
  const key = `${settings.format}:${settings.quality}`
  let p = headers.get(key)
  if (!p) {
    p = encodeCanvas(makeCanvas(8, 8), settings.format, settings.quality).then(
      (b) => b.size,
      () => 0,
    )
    headers.set(key, p)
  }
  return p
}

export async function estimateDraft(draft: Draft, settings: Pick<ExportSettings, 'format' | 'quality'>, extraBytes = 0): Promise<Estimate> {
  const blob = await encodeCanvas(draft.canvas, settings.format, settings.quality)
  if (!draft.strips) return { bytes: blob.size + extraBytes, exact: true, blob }
  let bytes = 0
  let pixels = 0
  for (const s of draft.strips) {
    bytes += (await encodeCanvas(s, settings.format, settings.quality)).size
    pixels += s.width * s.height
  }
  const header = await headerBytes(settings)
  return { bytes: scaleBytes(bytes, pixels, draft.plan.drawW * draft.plan.drawH, draft.strips.length, header) + extraBytes, exact: false, blob }
}
