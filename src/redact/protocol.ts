// 가리기 워커와 주고받는 것
import type { RedactColor, RedactMode } from '../core/types'
import type { Box } from './ops'

export interface RedactJob {
  mode: RedactMode
  /** 조각 크기 */
  w: number
  h: number
  /** 조각 RGB(보이는 값 0..255) */
  data: Float32Array
  /** 조각 안의 가릴 네모 */
  box: Box
  /** 조각 안의 다른 가릴 네모 — 그 안의 값은 쓰지 않고 건드리지도 않는다 */
  avoid: Box[]
  unit: number
  strength: number
  color: RedactColor
  seed: number
}

export type Backend = 'webgpu' | 'wasm'

export type ToWorker =
  | { type: 'run'; id: number; job: RedactJob }
  /** 모델 받기 + 준비. cachedOnly 면 받아 둔 것이 있을 때만 */
  | { type: 'model-load'; url: string; cachedOnly?: boolean; wasmOnly?: boolean }
  | { type: 'model-cancel' }

export type FromWorker =
  | { type: 'done'; id: number; rgb: Float32Array; alpha: Float32Array; holeRatio: number; ms: number; inferMs?: number }
  /** modelFailed = 모델을 돌리다 실패(메모리 부족 등) — 모델 없는 메우기로 다시 부탁한다 */
  | { type: 'error'; id: number; message: string; modelFailed?: boolean }
  | { type: 'model-progress'; stage: 'download' | 'session'; loaded: number; total: number }
  | { type: 'model-ready'; backend: Backend; threads: number; downloadMs: number; sessionMs: number; cached: boolean }
  /** reason: absent = cachedOnly 인데 받아 둔 것이 없다 */
  | { type: 'model-error'; reason: 'absent' | 'cancel' | 'network' | 'memory' | 'other'; message: string }
