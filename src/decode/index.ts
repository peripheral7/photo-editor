// 디코더 들머리 — 파일 → DecodedImage. 실제 일은 워커(worker.ts)가 한다
import type { DecodedImage, DecodeOptions, Decoder } from '../core/types'
import { attachPrepared } from '../engine/prepare'
import { ALL_EXT, extOf } from './formats'
import { DecodeError, type WorkerRequest, type WorkerResponse } from './protocol'

export { DecodeError } from './protocol'
export type { DecodeErrorCode } from './protocol'

interface Job {
  id: number
  request: WorkerRequest
  opts?: DecodeOptions
  resolve: (value: DecodedImage | ImageBitmap) => void
  reject: (reason: unknown) => void
  onAbort?: () => void
}

/**
 * 워커 하나 + 차례 줄. 한 번에 한 일만 맡긴다 —
 * RAW 는 수백 MB 를 쓰고, 취소는 워커를 버리는 것뿐이라(wasm 은 중간에 못 멈춘다) 겹치지 않게 한다.
 */
class Lane {
  private worker: Worker | null = null
  private queue: Job[] = []
  private active: Job | null = null

  private spawn(): Worker {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<WorkerResponse>) => this.onMessage(e.data)
    w.onerror = (e) => this.crash(e.message || 'decode worker failed')
    w.onmessageerror = () => this.crash('decode worker message error')
    return w
  }

  private drop(): void {
    if (!this.worker) return
    this.worker.onmessage = null
    this.worker.onerror = null
    this.worker.terminate()
    this.worker = null
  }

  private crash(message: string): void {
    const job = this.active
    this.drop()
    if (job) this.finish(job, () => job.reject(new DecodeError('failed', message)))
  }

  private finish(job: Job, settle: () => void): void {
    if (job.onAbort && job.opts?.signal) job.opts.signal.removeEventListener('abort', job.onAbort)
    if (this.active === job) this.active = null
    settle()
    this.next()
  }

  private next(): void {
    if (this.active) return
    const job = this.queue.shift()
    if (!job) return
    this.active = job
    try {
      this.worker ??= this.spawn()
      this.worker.postMessage(job.request)
    } catch (err) {
      this.drop()
      this.finish(job, () => job.reject(new DecodeError('failed', err instanceof Error ? err.message : 'cannot start decode worker')))
    }
  }

  private onMessage(msg: WorkerResponse): void {
    const job = this.active
    if (!job || msg.id !== job.id) {
      // 버린 일의 늦은 답 — 비트맵은 닫아 준다
      if (msg.type === 'thumb') msg.bitmap.close()
      else if ((msg.type === 'done' || msg.type === 'preview') && msg.image.pixels.type === 'bitmap') msg.image.pixels.bitmap.close()
      return
    }
    switch (msg.type) {
      case 'progress':
        job.opts?.onProgress?.(msg.progress)
        break
      case 'preview':
        job.opts?.onPreview?.(msg.image)
        break
      case 'done':
        // 큰 RAW 뒤에는 워커를 버려 wasm 메모리를 돌려받는다
        if (msg.recycle) this.drop()
        // 워커가 다듬어 둔 것을 그림에 붙여 둔다 — 엔진이 setImage 에서 찾아 쓴다
        if (msg.prepared) attachPrepared(msg.image, msg.prepared)
        this.finish(job, () => job.resolve(msg.image))
        break
      case 'thumb':
        if (msg.recycle) this.drop()
        this.finish(job, () => job.resolve(msg.bitmap))
        break
      case 'error':
        this.finish(job, () => job.reject(new DecodeError(msg.code, msg.message)))
        break
    }
  }

  run(request: WorkerRequest, opts?: DecodeOptions): Promise<DecodedImage | ImageBitmap> {
    return new Promise((resolve, reject) => {
      const signal = opts?.signal
      if (signal?.aborted) {
        reject(new DecodeError('aborted', 'aborted'))
        return
      }
      const job: Job = { id: request.id, request, opts, resolve, reject }
      if (signal) {
        job.onAbort = () => {
          if (this.active === job) {
            // 푸는 중 — 워커째 버린다. 다음 일은 새 워커에서
            this.drop()
            this.finish(job, () => reject(new DecodeError('aborted', 'aborted')))
          } else {
            this.queue = this.queue.filter((j) => j !== job)
            reject(new DecodeError('aborted', 'aborted'))
          }
        }
        signal.addEventListener('abort', job.onAbort, { once: true })
      }
      this.queue.push(job)
      this.next()
    })
  }
}

let seq = 0
// 큰 그림 풀기와 작은 그림 만들기는 서로 기다리지 않게 줄을 나눈다
const heavy = new Lane()
const light = new Lane()

const MIME_BY_EXT: Record<string, string> = { heic: 'image/heic', heif: 'image/heif', avif: 'image/avif', tif: 'image/tiff', tiff: 'image/tiff' }

export const decoder: Decoder = {
  extensions: ALL_EXT,
  // RAW 는 MIME 이 없어 확장자로, 휴대폰 사진 고르기를 위해 image/* 도 함께
  accept: ['image/*', ...ALL_EXT.map((e) => `.${e}`), ...new Set(Object.values(MIME_BY_EXT))].join(','),

  isSupported(file: File): boolean {
    const ext = extOf(file.name)
    if (ext && ALL_EXT.includes(ext)) return true
    return file.type.startsWith('image/') && !file.type.includes('svg')
  },

  decode(file: File, opts: DecodeOptions = {}): Promise<DecodedImage> {
    const id = ++seq
    const request: WorkerRequest = {
      id,
      type: 'decode',
      file,
      opts: { maxEdge: Math.max(0, Math.round(opts.maxEdge ?? 0)), half: !!opts.half, wantPreview: !!opts.onPreview },
    }
    return heavy.run(request, opts) as Promise<DecodedImage>
  },

  thumbnail(file: File, size: number): Promise<ImageBitmap> {
    const id = ++seq
    return light.run({ id, type: 'thumbnail', file, size: Math.max(16, Math.round(size)) }) as Promise<ImageBitmap>
  },
}
