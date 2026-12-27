// 엔진 들머리 — createRenderer(canvas)
import type { AnalysisImage, Histogram, Renderer } from '../core/types'
import { GlRenderer, type EngineOptions } from './renderer'

export type { EngineOptions } from './renderer'

/** WebGL2 가 없는 기기: 아무것도 그리지 않는 렌더러(caps.webgl2 = false 로 알린다) */
function nullRenderer(canvas: HTMLCanvasElement): Renderer {
  const emptyHist = (): Histogram => ({ r: new Uint32Array(256), g: new Uint32Array(256), b: new Uint32Array(256), l: new Uint32Array(256), total: 0, clipLow: 0, clipHigh: 0 })
  const emptyImage = (): AnalysisImage => ({ width: 1, height: 1, data: new Float32Array(3) })
  return {
    canvas,
    caps: { maxTextureSize: 0, floatTargets: false, webgl2: false },
    setImage: () => {},
    hasImage: () => false,
    sourceSize: () => ({ width: 0, height: 0 }),
    setParams: () => {},
    setLut: () => {},
    setFlags: () => {},
    setView: () => {},
    requestRender: () => {},
    onRendered: () => {},
    outputSize: () => ({ width: 0, height: 0 }),
    readAnalysis: emptyImage,
    readHistogram: emptyHist,
    renderThumb: () => new ImageData(1, 1),
    renderFull: () => Promise.reject(new Error('WebGL2 를 쓸 수 없는 기기예요')),
    sampleSource: () => [0, 0, 0],
    dispose: () => {},
  }
}

export function createRenderer(canvas: HTMLCanvasElement, opts: EngineOptions = {}): Renderer {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  })
  if (!gl) return nullRenderer(canvas)
  return new GlRenderer(canvas, gl, opts)
}
