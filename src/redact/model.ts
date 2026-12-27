// 메우기 모델(LaMa ONNX) — 워커 안에서만 쓴다. 받기(진행률 · 취소 · Cache Storage) → 세션 → 추론
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { MODEL_SIZE } from './ops'
import type { Backend, FromWorker } from './protocol'

const CACHE_NAME = 'hyeonsangsil-model-v1'
/**
 * 꺼 둠(USE_WEBGPU): WebGPU 로 먼저 열기. 진짜 그래픽 카드에서 돌려 보지 못했고, 소프트웨어 WebGPU 로는 400초 안에 끝나지 않았다.
 * 켜면 WebGPU 가 되는 브라우저에서 그쪽을 먼저 쓰고 못 열면 WASM 으로 간다 @todo
 */
const USE_WEBGPU = false
/** 스레드는 격리된 페이지(crossOriginIsolated)에서만 쓸 수 있다 */
const MAX_THREADS = 4

type Ort = typeof import('onnxruntime-web')
type Session = import('onnxruntime-web').InferenceSession

let ort: Ort | null = null
let session: Session | null = null
let backend: Backend = 'wasm'
let aborter: AbortController | null = null

export const modelReady = (): boolean => !!session

export function cancelModel(): void {
  aborter?.abort()
}

const isAbort = (err: unknown): boolean => err instanceof DOMException && err.name === 'AbortError'

const isMemory = (err: unknown): boolean => {
  const text = err instanceof Error ? `${err.name} ${err.message}` : String(err)
  return err instanceof RangeError || /out of memory|bad_alloc|allocation failed|Array buffer allocation|std::bad_alloc|OOM/i.test(text)
}

async function cacheOf(): Promise<Cache | null> {
  try {
    return typeof caches === 'undefined' ? null : await caches.open(CACHE_NAME)
  } catch {
    return null
  }
}

async function readAll(res: Response, total: number, signal: AbortSignal, onProgress: (loaded: number, total: number) => void): Promise<Uint8Array> {
  const reader = res.body?.getReader()
  if (!reader) {
    const all = new Uint8Array(await res.arrayBuffer())
    onProgress(all.length, all.length)
    return all
  }
  let buf = new Uint8Array(total > 0 ? total : 1 << 24)
  let loaded = 0
  let last = 0
  for (;;) {
    if (signal.aborted) {
      void reader.cancel()
      throw new DOMException('aborted', 'AbortError')
    }
    const { done, value } = await reader.read()
    if (done) break
    if (loaded + value.length > buf.length) {
      const next = new Uint8Array(Math.max(buf.length * 2, loaded + value.length))
      next.set(buf.subarray(0, loaded))
      buf = next
    }
    buf.set(value, loaded)
    loaded += value.length
    const now = performance.now()
    if (now - last > 120) {
      last = now
      onProgress(loaded, total || loaded)
    }
  }
  onProgress(loaded, total || loaded)
  return loaded === buf.length ? buf : buf.slice(0, loaded)
}

async function fetchModel(url: string, cachedOnly: boolean, signal: AbortSignal, post: (m: FromWorker) => void): Promise<{ bytes: Uint8Array; cached: boolean } | null> {
  const progress = (loaded: number, total: number): void => post({ type: 'model-progress', stage: 'download', loaded, total })
  const cache = await cacheOf()
  const hit = cache ? await cache.match(url).catch(() => undefined) : undefined
  if (hit) {
    const bytes = new Uint8Array(await hit.arrayBuffer())
    progress(bytes.length, bytes.length)
    return { bytes, cached: true }
  }
  if (cachedOnly) return null
  const res = await fetch(url, { signal, credentials: 'omit' })
  if (!res.ok) throw new Error(`model: HTTP ${res.status}`)
  const total = Number(res.headers.get('content-length')) || 0
  const bytes = await readAll(res, total, signal, progress)
  if (total > 0 && bytes.length !== total) throw new Error('model: 받다가 끊김')
  // 다음에는 다시 받지 않는다(못 써도 이번 실행은 된다)
  if (cache) await cache.put(url, new Response(bytes.slice().buffer, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(bytes.length) } })).catch((err: unknown) => console.warn('[모델] 저장 실패', err))
  return { bytes, cached: false }
}

async function hasGpu(): Promise<boolean> {
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
    return !!gpu && !!(await gpu.requestAdapter())
  } catch {
    return false
  }
}

async function createSession(bytes: Uint8Array, wantGpu: boolean): Promise<number> {
  const threads = self.crossOriginIsolated ? Math.max(1, Math.min(MAX_THREADS, navigator.hardwareConcurrency || 1)) : 1
  if (USE_WEBGPU && wantGpu) {
    try {
      const mod = (await import('onnxruntime-web/webgpu')) as unknown as Ort
      mod.env.wasm.numThreads = threads
      session = await mod.InferenceSession.create(bytes, { executionProviders: ['webgpu'], graphOptimizationLevel: 'all' })
      ort = mod
      backend = 'webgpu'
      return threads
    } catch (err) {
      console.warn('[모델] WebGPU 로 못 열어 WASM 으로', err)
      session = null
    }
  }
  const mod = (await import('onnxruntime-web/wasm')) as unknown as Ort
  mod.env.wasm.wasmPaths = { wasm: wasmUrl }
  mod.env.wasm.numThreads = threads
  session = await mod.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })
  ort = mod
  backend = 'wasm'
  return threads
}

export async function loadModel(url: string, opts: { cachedOnly: boolean; wasmOnly: boolean }, post: (m: FromWorker) => void): Promise<void> {
  if (session) {
    post({ type: 'model-ready', backend, threads: 0, downloadMs: 0, sessionMs: 0, cached: true })
    return
  }
  aborter = new AbortController()
  try {
    const t0 = performance.now()
    const got = await fetchModel(url, opts.cachedOnly, aborter.signal, post)
    if (!got) {
      post({ type: 'model-error', reason: 'absent', message: '' })
      return
    }
    const t1 = performance.now()
    post({ type: 'model-progress', stage: 'session', loaded: got.bytes.length, total: got.bytes.length })
    const threads = await createSession(got.bytes, USE_WEBGPU && !opts.wasmOnly && (await hasGpu()))
    post({ type: 'model-ready', backend, threads, downloadMs: t1 - t0, sessionMs: performance.now() - t1, cached: got.cached })
  } catch (err) {
    session = null
    const reason = isAbort(err) ? 'cancel' : isMemory(err) ? 'memory' : err instanceof TypeError ? 'network' : /HTTP|끊김/.test(String(err)) ? 'network' : 'other'
    post({ type: 'model-error', reason, message: err instanceof Error ? err.message : String(err) })
  } finally {
    aborter = null
  }
}

/** image [1,3,512,512] 0..1 · mask [1,1,512,512] → [3,512,512] */
export async function inpaint(image: Float32Array, mask: Float32Array): Promise<Float32Array> {
  if (!session || !ort) throw new Error('model: not ready')
  const S = MODEL_SIZE
  try {
    const feeds = { image: new ort.Tensor('float32', image, [1, 3, S, S]), mask: new ort.Tensor('float32', mask, [1, 1, S, S]) }
    const res = await session.run(feeds)
    const out = res[session.outputNames[0]]
    const data = (await out.getData()) as Float32Array
    return data instanceof Float32Array ? data : Float32Array.from(data as ArrayLike<number>)
  } catch (err) {
    // 다시 쓰지 못할 수 있다 — 버리고 모델 없는 길로
    void session.release().catch(() => {})
    session = null
    throw err
  }
}
