// 자동조정 — 분석(analyze) + 컨셉별 계산(autoAdjust). 순수 TS, DOM 없음.
//   const stats = analyze(renderer.readAnalysis(), { meta, linearSource, whiteLevel })   // 사진마다 한 번
//   const patch = autoAdjust(stats, 'balanced', { strength })                            // 컨셉 · 세기마다(풀이는 컨셉별로 한 번만)
//   params = applyPatch(params, patch)
// autoAdjust 는 AUTO_SECTIONS 의 구역을 늘 다 채워서 낸다(효과의 grainColor 만 뺀다) — 컨셉을 바꿔도 앞 컨셉의 그레인 · 곡선이 남지 않는다.
// 사용자가 손댄 구역을 지키려면 patch 에서 그 구역만 빼고 넣는다.
import type { AnalysisImage, ImageStats } from '../core/types'
import { analyzeImage } from './analyze'
import type { AnalyzeOptions } from './analyze'

export { AUTO_CONCEPTS, DEFAULT_CONCEPT } from './concepts'
export { autoAdjust, autoTone, autoWb, suggestConcept, predict, solveConcept, rawDetail, AUTO_SECTIONS } from './adjust'
export type { Prediction } from './adjust'
export { MODEL, configureModel } from './model'
export type { Stats, AnalyzeOptions } from './analyze'
export { estimateUpright, solveGuides, uprightAmount, detectSegments, UPRIGHT, UPRIGHT_TUNE } from './upright'
export type { GuideLine, UprightSolve, UprightLine, UprightSegment, UprightImage } from './upright'

/** 원본(보정 전) 작은 그림을 분석한다. RAW 면 linearSource · whiteLevel(DecodedImage.whiteLevel)을 넘긴다 */
export function analyze(img: AnalysisImage, opts?: AnalyzeOptions): ImageStats {
  return analyzeImage(img, opts)
}
