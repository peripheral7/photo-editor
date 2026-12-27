// 캔버스 → 파일: 형식 지원 판별 · 인코딩 · EXIF 끼워 넣기
import { app1Offset, app1Segment } from './exif'
import { FORMATS, FORMAT_ORDER, type ExportFormat } from './settings'

export type AnyCanvas = HTMLCanvasElement | OffscreenCanvas

/** encode = 브라우저가 그 형식으로 못 만든다, tooLarge = 캔버스가 너무 커서 못 만든다 */
export class EncodeError extends Error {
  readonly code: 'unsupported' | 'failed'
  constructor(code: 'unsupported' | 'failed') {
    super(`encode: ${code}`)
    this.name = 'EncodeError'
    this.code = code
  }
}

export function makeCanvas(width: number, height: number): AnyCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height)
  const c = document.createElement('canvas')
  c.width = width
  c.height = height
  return c
}

export type Ctx2d = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export function ctx2d(canvas: AnyCanvas): Ctx2d {
  const ctx = canvas.getContext('2d') as Ctx2d | null
  if (!ctx) throw new Error('2d 캔버스 없음')
  return ctx
}

function rawBlob(canvas: AnyCanvas, mime: string, quality: number | undefined): Promise<Blob | null> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type: mime, quality })
  return new Promise((resolve) => canvas.toBlob(resolve, mime, quality))
}

/** 그 형식으로 인코딩. 브라우저가 다른 형식(PNG)으로 바꿔 내면 unsupported */
export async function encodeCanvas(canvas: AnyCanvas, format: ExportFormat, quality: number): Promise<Blob> {
  const info = FORMATS[format]
  let blob: Blob | null
  try {
    blob = await rawBlob(canvas, info.mime, info.lossy ? Math.min(1, Math.max(0.01, quality / 100)) : undefined)
  } catch (err) {
    console.warn('[내보내기] 인코딩 실패', err)
    throw new EncodeError('failed')
  }
  if (!blob || blob.size === 0) throw new EncodeError('failed')
  if (blob.type !== info.mime) throw new EncodeError('unsupported')
  return blob
}

let supported: Promise<ExportFormat[]> | null = null

/** 이 브라우저가 인코딩할 수 있는 형식(결과 type 으로 판별). JPEG · PNG 는 늘 있다 */
export function supportedFormats(): Promise<ExportFormat[]> {
  supported ??= (async () => {
    const probe = makeCanvas(2, 2)
    ctx2d(probe).fillRect(0, 0, 2, 2)
    const ok: ExportFormat[] = []
    for (const id of FORMAT_ORDER) {
      if (id === 'jpeg' || id === 'png') {
        ok.push(id)
        continue
      }
      try {
        const blob = await rawBlob(probe, FORMATS[id].mime, 0.8)
        if (blob && blob.type === FORMATS[id].mime) ok.push(id)
      } catch {
        // 못 만드는 형식
      }
    }
    return ok
  })()
  return supported
}

/** JPEG 파일에 EXIF(APP1 본문)를 넣는다. 파일을 통째로 읽지 않고 머리만 본다 */
export async function attachExif(jpeg: Blob, body: Uint8Array): Promise<Blob> {
  const seg = app1Segment(body)
  if (!seg) return jpeg
  const head = new Uint8Array(await jpeg.slice(0, 256).arrayBuffer())
  const at = app1Offset(head)
  if (at < 0) return jpeg
  return new Blob([jpeg.slice(0, at), seg as BlobPart, jpeg.slice(at)], { type: jpeg.type })
}
