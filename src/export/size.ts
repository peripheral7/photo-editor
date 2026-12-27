// 내보낼 크기 계산(순수 함수): 설정 + 결과 그림 크기 → 파일 화소 · 그림 자리 · 그릴 크기
import type { Size } from '../core/geometry'
import { EDGE_MAX, type ExportSettings } from './settings'

export type SizeSettings = Pick<ExportSettings, 'sizeMode' | 'percent' | 'absKind' | 'absPixels' | 'megapixels' | 'fixedW' | 'fixedH' | 'fit' | 'upscale'>

/** 확대했을 때 넓이 끝(화소) */
export const AREA_MAX = 120e6

/** 엔진이 세부(선명 · 노이즈)를 계산하는 가장 작은 배율 @sync engine/tuning DETAIL_MIN_SCALE */
export const DETAIL_MIN_SCALE = 0.3

export interface SizePlan {
  /** 파일 화소 */
  width: number
  height: number
  /** 파일 안에서 그림이 놓이는 자리 */
  dx: number
  dy: number
  drawW: number
  drawH: number
  /** 결과 그림에서 쓰는 부분(0..1). 채우기에서만 일부 */
  crop: { x: number; y: number; w: number; h: number }
  /** 그림 화소 배율(1 = 원본 크기) */
  scale: number
  /** 여백이 있는가(안에 맞추기) */
  padded: boolean
  /** 가운데가 잘리는가(채우기) */
  cropped: boolean
  /** noUpscale = 확대를 막아 지정보다 작다, capped = 끝 크기에 걸렸다 */
  note: 'none' | 'noUpscale' | 'capped'
}

const px = (v: number): number => Math.max(1, Math.round(v))

const FULL = { x: 0, y: 0, w: 1, h: 1 }

/** 비율을 지킨 크기. pin 쪽 변은 딱 그 값 */
function scaled(src: Size, k: number, pin?: { axis: 'w' | 'h'; value: number }): Size {
  if (pin?.axis === 'w') return { width: px(pin.value), height: px((src.height * pin.value) / src.width) }
  if (pin?.axis === 'h') return { width: px((src.width * pin.value) / src.height), height: px(pin.value) }
  return { width: px(src.width * k), height: px(src.height * k) }
}

function whole(size: Size, scale: number, note: SizePlan['note']): SizePlan {
  return { width: size.width, height: size.height, dx: 0, dy: 0, drawW: size.width, drawH: size.height, crop: FULL, scale, padded: false, cropped: false, note }
}

/** 한 변을 값에 맞춘 비율 유지 크기 */
function byEdge(src: Size, axis: 'w' | 'h', value: number, upscale: boolean): SizePlan {
  const edge = axis === 'w' ? src.width : src.height
  const k = value / edge
  if (k > 1 && !upscale) return whole({ ...src }, 1, 'noUpscale')
  return whole(scaled(src, k, { axis, value }), k, 'none')
}

function limit(plan: SizePlan, src: Size): SizePlan {
  const edgeMax = Math.max(EDGE_MAX, src.width, src.height)
  const areaMax = Math.max(AREA_MAX, src.width * src.height)
  const f = Math.min(1, edgeMax / plan.width, edgeMax / plan.height, Math.sqrt(areaMax / (plan.width * plan.height)))
  if (f >= 1) return plan
  const width = Math.max(1, Math.floor(plan.width * f))
  const height = Math.max(1, Math.floor(plan.height * f))
  const drawW = Math.min(width, px(plan.drawW * f))
  const drawH = Math.min(height, px(plan.drawH * f))
  return { ...plan, width, height, drawW, drawH, dx: Math.floor((width - drawW) / 2), dy: Math.floor((height - drawH) / 2), scale: plan.scale * f, note: 'capped' }
}

/**
 * src = 자르기 · 돌리기를 마친 결과 그림 크기(원본 해상도).
 * 확대를 막으면(기본) 지정한 크기보다 작아질 수 있다 — 고정 화소는 비율을 지킨 채 파일이 작아진다.
 */
export function planSize(src: Size, s: SizeSettings): SizePlan {
  const w = Math.max(1, Math.round(src.width))
  const h = Math.max(1, Math.round(src.height))
  const size: Size = { width: w, height: h }
  const landscape = w >= h
  let plan: SizePlan

  if (s.sizeMode === 'percent') {
    const k = s.percent / 100
    plan = k > 1 && !s.upscale ? whole(size, 1, 'noUpscale') : whole(scaled(size, k), k, 'none')
  } else if (s.sizeMode === 'absolute') {
    if (s.absKind === 'mp') {
      // 상한 — 넘을 때만 줄인다
      const k = Math.sqrt((s.megapixels * 1e6) / (w * h))
      plan = k >= 1 ? whole(size, 1, 'none') : whole({ width: Math.max(1, Math.floor(w * k)), height: Math.max(1, Math.floor(h * k)) }, k, 'none')
    } else {
      const axis: 'w' | 'h' = s.absKind === 'width' ? 'w' : s.absKind === 'height' ? 'h' : (s.absKind === 'long') === landscape ? 'w' : 'h'
      plan = byEdge(size, axis, s.absPixels, s.upscale)
    }
  } else if (s.sizeMode === 'fixed') {
    const W = px(s.fixedW)
    const H = px(s.fixedH)
    if (s.fit === 'inside') {
      // 상자 안에 들어가는 가장 큰 크기(늘이지 않음)
      const axis: 'w' | 'h' = W / w <= H / h ? 'w' : 'h'
      plan = byEdge(size, axis, axis === 'w' ? W : H, s.upscale)
    } else if (s.fit === 'cover') {
      let k = Math.max(W / w, H / h)
      let out: Size = { width: W, height: H }
      let note: SizePlan['note'] = 'none'
      if (k > 1 && !s.upscale) {
        out = { width: Math.min(w, px(W / k)), height: Math.min(h, px(H / k)) }
        k = 1
        note = 'noUpscale'
      }
      const cw = Math.min(1, out.width / (w * k))
      const ch = Math.min(1, out.height / (h * k))
      const cropped = cw < 1 - 1e-9 || ch < 1 - 1e-9
      plan = { width: out.width, height: out.height, dx: 0, dy: 0, drawW: out.width, drawH: out.height, crop: { x: (1 - cw) / 2, y: (1 - ch) / 2, w: cw, h: ch }, scale: k, padded: false, cropped, note }
    } else {
      let k = Math.min(W / w, H / h)
      let out: Size = { width: W, height: H }
      let note: SizePlan['note'] = 'none'
      if (k > 1 && !s.upscale) {
        out = { width: px(W / k), height: px(H / k) }
        k = 1
        note = 'noUpscale'
      }
      const drawW = Math.min(out.width, px(w * k))
      const drawH = Math.min(out.height, px(h * k))
      plan = {
        width: out.width,
        height: out.height,
        dx: Math.floor((out.width - drawW) / 2),
        dy: Math.floor((out.height - drawH) / 2),
        drawW,
        drawH,
        crop: FULL,
        scale: k,
        padded: drawW < out.width || drawH < out.height,
        cropped: false,
        note,
      }
    }
  } else {
    plan = whole(size, 1, 'none')
  }
  return limit(plan, size)
}

export interface RenderPlan {
  /** renderFull 의 maxEdge */
  maxEdge: number
  /** 엔진이 돌려줄 캔버스 크기 */
  width: number
  height: number
  /** 그 캔버스에서 쓰는 부분(화소) */
  sx: number
  sy: number
  sw: number
  sh: number
  /** true 면 쓰는 부분을 그림 자리 크기로 다시 줄이거나 늘린다(false = 화소 그대로 옮김) */
  resample: boolean
}

/** 엔진 renderFull 이 maxEdge 로 내는 크기 */
export function engineSize(out: Size, maxEdge: number): Size {
  const k = Math.min(1, maxEdge / Math.max(out.width, out.height))
  return { width: Math.max(1, Math.round(out.width * k)), height: Math.max(1, Math.round(out.height * k)) }
}

/**
 * 얼마나 크게 그릴지. full = 파일로 내보낼 때(줄이는 크기도 원본 크기로 그린다).
 * 빠른 길(미리보기): 큰 축소는 엔진이 바로 그 크기로 그리고,
 * 세부가 빠지는 배율(DETAIL_MIN_SCALE 미만)은 2배씩 큰 크기로 그린 뒤 2D 에서 줄인다.
 */
export function planRender(out: Size, plan: SizePlan, full = false): RenderPlan {
  const long = Math.max(out.width, out.height)
  const k = Math.max(plan.drawW / (plan.crop.w * out.width), plan.drawH / (plan.crop.h * out.height))
  if (full && k < 1) {
    // 원본 크기로 그리고 밖에서 줄인다(또렷함 · 그레인이 100% 화면과 같다)
    return { maxEdge: long, width: out.width, height: out.height, sx: plan.crop.x * out.width, sy: plan.crop.y * out.height, sw: plan.crop.w * out.width, sh: plan.crop.h * out.height, resample: true }
  }
  let kr = 1
  if (k < 1) {
    kr = k
    while (kr < DETAIL_MIN_SCALE) kr *= 2
    kr = Math.min(1, kr)
  }
  const direct = k < 1 && kr === k
  let maxEdge = Math.min(long, Math.max(1, Math.ceil(long * kr - 1e-6)))
  let size = engineSize(out, maxEdge)
  if (direct) {
    // 화소 그대로 옮기려면 쓰는 부분이 그림 자리보다 작으면 안 된다
    while (maxEdge < long && (Math.round(size.width * plan.crop.w) < plan.drawW || Math.round(size.height * plan.crop.h) < plan.drawH)) {
      maxEdge++
      size = engineSize(out, maxEdge)
    }
  }
  const exact = (direct || k === 1) && size.width * plan.crop.w >= plan.drawW - 0.5 && size.height * plan.crop.h >= plan.drawH - 0.5 && size.width >= plan.drawW && size.height >= plan.drawH
  if (exact) {
    const sx = Math.min(size.width - plan.drawW, Math.max(0, Math.round(plan.crop.x * size.width + (plan.crop.w * size.width - plan.drawW) / 2)))
    const sy = Math.min(size.height - plan.drawH, Math.max(0, Math.round(plan.crop.y * size.height + (plan.crop.h * size.height - plan.drawH) / 2)))
    return { maxEdge, width: size.width, height: size.height, sx, sy, sw: plan.drawW, sh: plan.drawH, resample: false }
  }
  return {
    maxEdge,
    width: size.width,
    height: size.height,
    sx: plan.crop.x * size.width,
    sy: plan.crop.y * size.height,
    sw: plan.crop.w * size.width,
    sh: plan.crop.h * size.height,
    resample: true,
  }
}

/** 화면 글: 12.3 MP */
export const megapixels = (w: number, h: number): number => (w * h) / 1e6
