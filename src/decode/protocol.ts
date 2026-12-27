// 워커와 주고받는 글 규격
import type { DecodedImage, DecodeProgress } from '../core/types'
import type { Prepared } from '../engine/prepare'

/** 실패 까닭 — 화면이 안내 글을 고르는 열쇠 */
export type DecodeErrorCode = 'aborted' | 'unsupported' | 'corrupt' | 'memory' | 'failed'

export class DecodeError extends Error {
  readonly code: DecodeErrorCode
  constructor(code: DecodeErrorCode, message: string) {
    super(message)
    this.name = code === 'aborted' ? 'AbortError' : 'DecodeError'
    this.code = code
  }
}

export interface WorkerDecodeOptions {
  maxEdge: number
  half: boolean
  wantPreview: boolean
}

export type WorkerRequest =
  | { id: number; type: 'decode'; file: File; opts: WorkerDecodeOptions }
  | { id: number; type: 'thumbnail'; file: File; size: number }

export type WorkerResponse =
  | { id: number; type: 'progress'; progress: DecodeProgress }
  | { id: number; type: 'preview'; image: DecodedImage }
  /**
   * recycle = 큰 RAW 를 풀어 wasm 메모리가 커졌다(워커를 새로 띄워 돌려받는다).
   * prepared = 큰 16비트 그림을 엔진이 바로 올릴 수 있게 워커에서 다듬어 둔 것(줄인 판 · 길잡이) — 화면 스레드가 멈추지 않게
   */
  | { id: number; type: 'done'; image: DecodedImage; recycle: boolean; prepared?: Prepared }
  | { id: number; type: 'thumb'; bitmap: ImageBitmap; recycle: boolean }
  | { id: number; type: 'error'; code: DecodeErrorCode; message: string }
