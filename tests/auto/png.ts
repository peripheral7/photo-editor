// 시험용 PNG 읽기(8비트 RGB · RGBA, 인터레이스 없음) → 줄인 선형 RGB
import { srgbToLinear } from '../../src/core/color'
import type { AnalysisImage } from '../../src/core/types'

const paeth = (a: number, b: number, c: number): number => {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

/** data: URL(?inline 으로 불러온 것) → 긴 변 maxEdge 로 줄인 선형 그림 */
export async function readPng(dataUrl: string, maxEdge = 256): Promise<AnalysisImage> {
  const bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1))
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  const view = new DataView(bytes.buffer)
  let pos = 8
  let width = 0
  let height = 0
  let channels = 3
  const idat: Uint8Array[] = []
  while (pos < bytes.length) {
    const len = view.getUint32(pos)
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7])
    if (type === 'IHDR') {
      width = view.getUint32(pos + 8)
      height = view.getUint32(pos + 12)
      const depth = bytes[pos + 16]
      const color = bytes[pos + 17]
      if (depth !== 8 || (color !== 2 && color !== 6) || bytes[pos + 20] !== 0) throw new Error('png: 8비트 RGB(A) 만')
      channels = color === 6 ? 4 : 3
    } else if (type === 'IDAT') idat.push(bytes.subarray(pos + 8, pos + 8 + len))
    else if (type === 'IEND') break
    pos += 12 + len
  }
  const stream = new Blob(idat as BlobPart[]).stream().pipeThrough(new DecompressionStream('deflate'))
  const raw = new Uint8Array(await new Response(stream).arrayBuffer())
  const stride = width * channels
  const px = new Uint8Array(stride * height)
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x]
      const a = x >= channels ? px[y * stride + x - channels] : 0
      const b = y > 0 ? px[(y - 1) * stride + x] : 0
      const c = x >= channels && y > 0 ? px[(y - 1) * stride + x - channels] : 0
      px[y * stride + x] = (v + (f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? paeth(a, b, c) : 0)) & 255
    }
  }
  // 선형에서 상자 평균으로 줄이기
  const k = Math.max(1, Math.ceil(Math.max(width, height) / maxEdge))
  const w = Math.floor(width / k)
  const h = Math.floor(height / k)
  const lut = new Float32Array(256)
  for (let i = 0; i < 256; i++) lut[i] = srgbToLinear(i / 255)
  const data = new Float32Array(w * h * 3)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let ch = 0; ch < 3; ch++) {
        let s = 0
        for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) s += lut[px[(y * k + j) * stride + (x * k + i) * channels + ch]]
        data[(y * w + x) * 3 + ch] = s / (k * k)
      }
  return { width: w, height: h, data }
}
