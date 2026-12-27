// 워커와 주고받는 글 규격
import type { DecodedImage, DecodeProgress } from '../core/types'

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
  /** recycle = 큰 RAW 를 풀어 wasm 메모리가 커졌다(워커를 새로 띄워 돌려받는다) */
  | { id: number; type: 'done'; image: DecodedImage; recycle: boolean }
  | { id: number; type: 'thumb'; bitmap: ImageBitmap; recycle: boolean }
  | { id: number; type: 'error'; code: DecodeErrorCode; message: string }
