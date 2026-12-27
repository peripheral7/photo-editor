// 상태에 넣지 않는 것(직렬화 안 되는 것): 렌더러 · 디코드 결과 · 진행 중 작업
import type { DecodedImage, Renderer } from '../core/types'

const KEEP_DECODED = 2

interface Runtime {
  renderer: Renderer | null
  /** 보기 창 요소(좌표 기준) */
  stage: HTMLElement | null
  /** 최근 디코드 결과(문서 id → 그림). 쓴 차례대로 */
  decoded: Map<string, DecodedImage>
  loading: { id: string; ac: AbortController } | null
}

export const runtime: Runtime = {
  renderer: null,
  stage: null,
  decoded: new Map(),
  loading: null,
}

export function rememberDecoded(id: string, img: DecodedImage): void {
  runtime.decoded.delete(id)
  runtime.decoded.set(id, img)
  while (runtime.decoded.size > KEEP_DECODED) {
    const oldest = runtime.decoded.keys().next().value
    if (oldest === undefined) break
    runtime.decoded.delete(oldest)
  }
}

export function recallDecoded(id: string): DecodedImage | undefined {
  const img = runtime.decoded.get(id)
  if (img) rememberDecoded(id, img)
  return img
}

export function forgetDecoded(id: string): void {
  runtime.decoded.delete(id)
}

export function abortLoading(exceptId?: string): void {
  if (!runtime.loading || runtime.loading.id === exceptId) return
  runtime.loading.ac.abort()
  runtime.loading = null
}
