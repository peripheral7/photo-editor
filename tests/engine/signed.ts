// 부호 있는 선형 원본(0점이 있는 16비트) 검사 — 어두운 곳 노이즈를 평균한 뒤에만 0 에서 자르는지. 수치만 돌려준다(판정은 browser.test.ts)
import type { DecodedImage } from '../../src/core/types'
import type { EngineApi } from './page'

const B = 4096
// 참값(저장 단위, 0점 위) · 노이즈 폭: 화소의 1/3 쯤이 음수가 된다
const MEAN = 60
const SIGMA = 150

const hash = (x: number, y: number, c: number): number => {
  let h = (x * 374761393 + y * 668265263 + c * 2147483647) | 0
  h = (h ^ (h >>> 13)) * 1274126177
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
const gauss = (x: number, y: number, c: number): number => Math.sqrt(-2 * Math.log(hash(x, y, c) + 1e-9)) * Math.cos(2 * Math.PI * hash(x, y, c + 7))

function make(w: number, h: number, noise: number): DecodedImage {
  const data = new Uint16Array(w * h * 3)
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 3) {
      // 밝기 노이즈(세 채널 같이) + 채널마다 따로 노는 몫
      const g = gauss(x, y, 0)
      for (let c = 0; c < 3; c++) data[i + c] = Math.max(0, Math.round(B + MEAN + noise * (0.8 * g + 0.6 * gauss(x, y, c + 1))))
    }
  return { kind: 'raw', width: w, height: h, pixels: { type: 'u16', data, channels: 3, linear: true, black: B }, baseExposure: 2, whiteLevel: 4, meta: { fileName: 'signed', fileSize: 0, format: 'TEST', width: w, height: h, bitDepth: 16 } }
}

export function makeSignedSuite(E: EngineApi) {
  /** 화면 값 평균 · 검은 화소 비율 · 채도 */
  const read = (d: ImageData): { mean: number; black: number; sat: number } => {
    const s = E.stats(d)
    let black = 0
    for (let i = 0; i < d.data.length; i += 4) if (d.data[i] + d.data[i + 1] + d.data[i + 2] <= 6) black++
    return { mean: s.mean * 255, black: black / (d.data.length / 4), sat: s.sat * 255 }
  }

  async function signedSource(): Promise<Record<string, number>> {
    const o: Record<string, number> = {}
    // 어두운 값이 화면 중간 밝기로 오게 올린다
    const up = { light: { exposure: 4 } }
    const nr = { ...up, detail: { noise: 40, colorNoise: 40 } }
    const view = { width: 400, height: 300, scale: 1 }
    for (const [name, w, h] of [['small', 1536, 1024], ['big', 2400, 1600]] as const) {
      // 선형 원본 상태로 바꾼 뒤 그림만 갈아 끼운다
      E.loadLinear(64, 64)
      E.R.setImage(make(w, h, 0))
      await E.whenReady()
      const cleanFit = read(E.thumb(up, 192)).mean
      E.frame(up, view)
      const clean100 = read(E.grab()).mean
      E.R.setImage(make(w, h, SIGMA))
      await E.whenReady()
      // 맞춤 화면(밉 평균): 노이즈 없는 그림과 같은 밝기 — 화소마다 자른 뒤 평균하면 뜬다
      o[`${name}_fit`] = read(E.thumb(up, 192)).mean - cleanFit
      o[`${name}_clean`] = cleanFit
      // 100%: 노이즈 줄이기 끔 = 화소마다 자름(검은 점), 켬 = 이웃과 평균한 뒤 자름
      E.frame(up, view)
      const off = read(E.grab())
      E.frame(nr, view)
      const on = read(E.grab())
      o[`${name}_offBlack`] = off.black
      o[`${name}_onBlack`] = on.black
      o[`${name}_onMean`] = on.mean - clean100
      o[`${name}_offSat`] = off.sat
      o[`${name}_onSat`] = on.sat
      // 분석용 작은 그림도 평균한 뒤 자른 값
      const a = E.R.readAnalysis(64)
      let sum = 0
      for (let i = 0; i < a.data.length; i++) sum += a.data[i]
      o[`${name}_analysis`] = sum / a.data.length / ((MEAN / (65535 - B)) * 4)
    }
    return o
  }

  return { signedSource }
}
