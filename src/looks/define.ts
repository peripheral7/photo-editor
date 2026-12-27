// 필터 자료를 적는 도우미 — 자료 파일(data/*.ts)에서만 쓴다
import { SLIDERS } from '../core/defaults'
import { HUE_BANDS, type GradeWheel, type HueBand } from '../core/types'

const def = (key: string): number => SLIDERS[key].def

/** 색상 칸 이름 → 8칸 배열(안 적은 칸 0) */
export function bands(v: Partial<Record<HueBand, number>>): number[] {
  return HUE_BANDS.map((b) => v[b] ?? 0)
}

/** 색 보정 바퀴: 색상(도) · 채도 · 밝기 */
export const wheel = (h: number, s: number, l = 0): GradeWheel => ({ h, s, l })

/** 그레인: 양 · 크기 · 거칠기. 크기 · 거칠기는 보일 값으로 적는다(기본값과의 차로 바뀜) */
export function grain(amount: number, size = def('effects.grainSize'), rough = def('effects.grainRough')) {
  return { grain: amount, grainSize: size - def('effects.grainSize'), grainRough: rough - def('effects.grainRough') }
}

/** 비네팅: 양(음수 = 어둡게) · 중간점 · 부드러움 · 둥글기. 양 말고는 보일 값 */
export function vignette(amount: number, mid = def('effects.vignetteMid'), feather = def('effects.vignetteFeather'), round = def('effects.vignetteRound')) {
  return {
    vignette: amount,
    vignetteMid: mid - def('effects.vignetteMid'),
    vignetteFeather: feather - def('effects.vignetteFeather'),
    vignetteRound: round - def('effects.vignetteRound'),
  }
}
