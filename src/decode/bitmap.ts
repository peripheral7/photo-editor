// 비트맵 도우미(워커 안 — createImageBitmap · OffscreenCanvas)
import { lumaSamplesRgba8, type Percentiles } from './exposure'
import { fitEdge } from './resize'

const STATS_EDGE = 256

export function canvas2d(width: number, height: number): { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D } {
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('2d context unavailable')
  return { canvas, ctx }
}

/** EXIF 방향(2..8)대로 돌리거나 뒤집은 새 비트맵. 받은 것은 닫는다 */
export function orientBitmap(bmp: ImageBitmap, orientation: number): ImageBitmap {
  if (orientation < 2 || orientation > 8) return bmp
  const w = bmp.width
  const h = bmp.height
  const swap = orientation >= 5
  const { canvas, ctx } = canvas2d(swap ? h : w, swap ? w : h)
  switch (orientation) {
    case 2:
      ctx.transform(-1, 0, 0, 1, w, 0)
      break
    case 3:
      ctx.transform(-1, 0, 0, -1, w, h)
      break
    case 4:
      ctx.transform(1, 0, 0, -1, 0, h)
      break
    case 5:
      ctx.transform(0, 1, 1, 0, 0, 0)
      break
    case 6:
      ctx.transform(0, 1, -1, 0, h, 0)
      break
    case 7:
      ctx.transform(0, -1, -1, 0, h, w)
      break
    default:
      ctx.transform(0, -1, 1, 0, 0, w)
  }
  ctx.drawImage(bmp, 0, 0)
  bmp.close()
  return canvas.transferToImageBitmap()
}

/** 긴 변을 maxEdge 로 줄인 새 비트맵(작으면 그대로). 받은 것은 닫는다 */
export async function shrinkBitmap(bmp: ImageBitmap, maxEdge: number): Promise<ImageBitmap> {
  const fit = fitEdge(bmp.width, bmp.height, maxEdge)
  if (!fit.shrink) return bmp
  const small = await createImageBitmap(bmp, { resizeWidth: fit.width, resizeHeight: fit.height, resizeQuality: 'high' })
  bmp.close()
  return small
}

/**
 * 파일(또는 그 조각)을 브라우저로 푼다. 그림 자신의 EXIF 방향은 브라우저가 적용하고,
 * orientation 은 그 위에 더 돌릴 값(RAW 내장 JPEG 처럼 그림 안에 방향이 없을 때).
 */
export async function decodeBlob(blob: Blob, maxEdge = 0, orientation = 1): Promise<ImageBitmap> {
  let bmp = await createImageBitmap(blob, { imageOrientation: 'from-image', colorSpaceConversion: 'default' })
  bmp = await shrinkBitmap(bmp, maxEdge)
  return orientBitmap(bmp, orientation)
}

/** 밝기 표본(작게 그려 읽는다) */
export function bitmapLuma(bmp: ImageBitmap): Percentiles {
  const fit = fitEdge(bmp.width, bmp.height, STATS_EDGE)
  const { ctx } = canvas2d(fit.width, fit.height)
  ctx.drawImage(bmp, 0, 0, fit.width, fit.height)
  return lumaSamplesRgba8(ctx.getImageData(0, 0, fit.width, fit.height).data)
}

/** RGB 8비트(알파 없음) → 비트맵 */
export async function rgb8ToBitmap(rgb: Uint8Array, width: number, height: number): Promise<ImageBitmap> {
  const rgba = new Uint8ClampedArray(width * height * 4)
  for (let i = 0, o = 0; o < rgba.length; i += 3, o += 4) {
    rgba[o] = rgb[i]
    rgba[o + 1] = rgb[i + 1]
    rgba[o + 2] = rgb[i + 2]
    rgba[o + 3] = 255
  }
  return createImageBitmap(new ImageData(rgba, width, height))
}
