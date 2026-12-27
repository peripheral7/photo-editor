// 「모델로 메우기」 최소 사양 — 실제로 잰 값만 적는다(README 「모델로 메우기 사양」과 같은 값).
// 잰 곳: CPU 4코어 · 메모리 16GB · GPU 없음, 헤드리스 Chromium, WASM. tests/redact/model.cjs
import type { Backend } from './protocol'

export const MODEL_SPEC = {
  /** 탭이 더 쓰는 메모리(GB) */
  memoryGb: 1,
  /** 준비(세션 만들기) 초 */
  sessionSec: [11, 19],
  /** 한 곳 추론 초: 스레드 1(격리 머리글 없는 배포) · 스레드 4(격리된 페이지) */
  inferSec1: 25,
  inferSec4: 12,
  note: {
    ko: '처음 한 번 208MB 를 받아요. 메모리를 1GB 쯤 더 쓰고, 준비에 11~19초, 한 곳에 21~29초 걸려요(4코어 PC, 그래픽 카드 없이 잰 값).',
    en: 'Downloads 208MB once. Uses about 1GB more memory, takes 11–19 s to start and 21–29 s per area (measured on a 4-core PC without a GPU).',
  },
}

/** 한 곳에 걸리는 초(잰 값). 못 잰 조합(WebGPU)은 null */
export function inferSeconds(backend: Backend | null, threads: number): number | null {
  if (backend !== 'wasm') return null
  return threads > 1 ? MODEL_SPEC.inferSec4 : MODEL_SPEC.inferSec1
}
