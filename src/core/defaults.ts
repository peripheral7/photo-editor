import type { CurvePoint, CurveSet, EditParams, GradeWheel, LocalMask, MaskAdjust, MaskType, ViewFlags } from './types'

export const IDENTITY_CURVE: CurvePoint[] = [
  [0, 0],
  [1, 1],
]

export function identityCurveSet(): CurveSet {
  const c = (): CurvePoint[] => IDENTITY_CURVE.map((p) => [p[0], p[1]] as CurvePoint)
  return { rgb: c(), r: c(), g: c(), b: c() }
}

const wheel = (): GradeWheel => ({ h: 0, s: 0, l: 0 })
const zeros8 = (): number[] => [0, 0, 0, 0, 0, 0, 0, 0]

/** 아무것도 하지 않는 편집값 — sRGB 원본이면 결과 = 원본 */
export function defaultParams(): EditParams {
  return {
    v: 1,
    profile: { base: 'auto' },
    wb: { temp: 0, tint: 0 },
    light: { exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0 },
    presence: { texture: 0, clarity: 0, dehaze: 0, vibrance: 0, saturation: 0 },
    curve: identityCurveSet(),
    hsl: { hue: zeros8(), sat: zeros8(), lum: zeros8() },
    grading: { shadows: wheel(), midtones: wheel(), highlights: wheel(), global: wheel(), blending: 50, balance: 0 },
    mono: { on: false, mix: zeros8() },
    detail: { sharpen: 0, sharpenRadius: 1, sharpenMasking: 0, noise: 0, colorNoise: 0 },
    effects: {
      grain: 0,
      grainSize: 25,
      grainRough: 50,
      grainColor: false,
      vignette: 0,
      vignetteMid: 50,
      vignetteRound: 0,
      vignetteFeather: 50,
      fade: 0,
      glow: 0,
      halation: 0,
    },
    geometry: { rotate90: 0, flipH: false, flipV: false, straighten: 0, vertical: 0, horizontal: 0, crop: { x: 0, y: 0, w: 1, h: 1 }, aspect: null },
    masks: [],
    redact: [],
    look: { id: null, strength: 100 },
    lut: { id: null, strength: 100 },
  }
}

export function defaultMaskAdjust(): MaskAdjust {
  return { exposure: 0, contrast: 0, highlights: 0, shadows: 0, temp: 0, tint: 0, saturation: 0, clarity: 0 }
}

export function defaultMask(type: MaskType, id: string): LocalMask {
  return type === 'linear'
    ? { id, type, on: true, invert: false, x0: 0.5, y0: 0.2, x1: 0.5, y1: 0.6, rx: 0.3, ry: 0.3, angle: 0, feather: 50, adj: defaultMaskAdjust() }
    : { id, type, on: true, invert: false, x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5, rx: 0.3, ry: 0.3, angle: 0, feather: 50, adj: defaultMaskAdjust() }
}

export const DEFAULT_FLAGS: ViewFlags = { before: false, clipWarn: false, maskOverlay: null, split: null }

/** 슬라이더 범위 · 걸음 · 기본값 한 곳. key = 'light.exposure' 같은 경로 */
export interface SliderSpec {
  min: number
  max: number
  step: number
  def: number
}

const pm100: SliderSpec = { min: -100, max: 100, step: 1, def: 0 }
const p100: SliderSpec = { min: 0, max: 100, step: 1, def: 0 }

export const SLIDERS: Record<string, SliderSpec> = {
  'wb.temp': pm100,
  'wb.tint': pm100,
  'light.exposure': { min: -5, max: 5, step: 0.01, def: 0 },
  'light.contrast': pm100,
  'light.highlights': pm100,
  'light.shadows': pm100,
  'light.whites': pm100,
  'light.blacks': pm100,
  'presence.texture': pm100,
  'presence.clarity': pm100,
  'presence.dehaze': pm100,
  'presence.vibrance': pm100,
  'presence.saturation': pm100,
  'grading.blending': { min: 0, max: 100, step: 1, def: 50 },
  'grading.balance': pm100,
  'detail.sharpen': { min: 0, max: 150, step: 1, def: 0 },
  'detail.sharpenRadius': { min: 0.5, max: 3, step: 0.1, def: 1 },
  'detail.sharpenMasking': p100,
  'detail.noise': p100,
  'detail.colorNoise': p100,
  'effects.grain': p100,
  'effects.grainSize': { min: 0, max: 100, step: 1, def: 25 },
  'effects.grainRough': { min: 0, max: 100, step: 1, def: 50 },
  'effects.vignette': pm100,
  'effects.vignetteMid': { min: 0, max: 100, step: 1, def: 50 },
  'effects.vignetteRound': pm100,
  'effects.vignetteFeather': { min: 0, max: 100, step: 1, def: 50 },
  'effects.fade': p100,
  'effects.glow': p100,
  'effects.halation': p100,
  'geometry.straighten': { min: -45, max: 45, step: 0.1, def: 0 },
  'geometry.vertical': { min: -30, max: 30, step: 0.1, def: 0 },
  'geometry.horizontal': { min: -30, max: 30, step: 0.1, def: 0 },
  'look.strength': { min: 0, max: 150, step: 1, def: 100 },
  'lut.strength': { min: 0, max: 100, step: 1, def: 100 },
  'hsl.*': pm100,
  'mono.mix.*': pm100,
  'mask.exposure': { min: -4, max: 4, step: 0.01, def: 0 },
  'mask.*': pm100,
  'mask.feather': { min: 0, max: 100, step: 1, def: 50 },
}
