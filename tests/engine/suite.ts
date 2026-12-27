// 브라우저에서 도는 엔진 검사 — 수치만 돌려주고 판정은 vitest(browser.test.ts)가 한다
import { linearToSrgb, srgbToLinear } from '../../src/core/color'
import { defaultParams } from '../../src/core/defaults'
import { maxCrop, orientedToSource, outputSize, outputToOriented, rotatedBounds } from '../../src/core/geometry'
import type { Geometry, LocalMask } from '../../src/core/types'
import type { EngineApi } from './page'
import { makePerspectiveSuite } from './perspective'
import { makeSignedSuite } from './signed'

const SCENE = '/tests/assets/scene.jpg'
const HAZE = '/tests/engine/assets/haze.jpg'
const NOISY = '/tests/engine/assets/noisy.jpg'
const BACKLIT = '/tests/engine/assets/backlit.jpg'

const mask = (over: Partial<LocalMask>, adj: Partial<LocalMask['adj']>): LocalMask => ({
  id: 'm',
  type: 'radial',
  on: true,
  invert: false,
  x0: 0.5,
  y0: 0.5,
  x1: 0.5,
  y1: 0.5,
  rx: 0.2,
  ry: 0.2,
  angle: 0,
  feather: 50,
  ...over,
  adj: { exposure: 0, contrast: 0, highlights: 0, shadows: 0, temp: 0, tint: 0, saturation: 0, clarity: 0, ...adj },
})

const z8 = (i: number, v: number): number[] => {
  const a = [0, 0, 0, 0, 0, 0, 0, 0]
  a[i] = v
  return a
}

export function makeSuite(E: EngineApi) {
  // ① 항등: 기본값 + sRGB 원본 → 원본과 ±1
  async function identity() {
    const out: Record<string, unknown> = {}
    for (const kind of ['bitmap', 'u8', 'u16'] as const) {
      await E.load(SCENE, kind)
      const orig = E.original as ImageData
      out[`${kind}_full`] = E.diff(await E.full(), orig)
      out[`${kind}_single`] = E.diff(E.thumb({}, 8192), orig)
    }
    // 'standard' 를 고르면 달라져야 한다(톤이 걸린다)
    out.standardDiffers = E.diff(E.thumb({ profile: { base: 'standard' } }, 8192), E.original as ImageData).mean
    return out
  }

  // ② 슬라이더 방향
  async function directions() {
    await E.load(SCENE)
    const S = (patch = {}, rect?: [number, number, number, number]) => E.stats(E.thumb(patch, 360), rect)
    const base = S()
    const sky: [number, number, number, number] = [0.05, 0.05, 0.6, 0.35]
    const sun: [number, number, number, number] = [0.74, 0.12, 0.82, 0.24]
    const grass: [number, number, number, number] = [0.05, 0.82, 0.3, 0.95]
    const dark: [number, number, number, number] = [0.02, 0.9, 0.08, 0.98]
    const skin: [number, number, number, number] = [0.39, 0.66, 0.45, 0.74]
    const redBox: [number, number, number, number] = [0.37, 0.82, 0.47, 0.95]
    const o: Record<string, number | boolean> = {}
    o.base = base.mean
    o.exposureUp = S({ light: { exposure: 1 } }).mean - base.mean
    o.exposureDown = S({ light: { exposure: -1 } }).mean - base.mean
    o.contrastUp = S({ light: { contrast: 100 } }).std - base.std
    o.contrastDown = S({ light: { contrast: -100 } }).std - base.std
    // 중간 회색(46%)보다 어두운 회색은 더 어둡게, 밝은 회색은 더 밝게
    const darkGray: [number, number, number, number] = [0.862, 0.87, 0.878, 0.93]
    const lightGray: [number, number, number, number] = [0.894, 0.87, 0.91, 0.93]
    o.darkGray = S({}, darkGray).mean
    o.lightGray = S({}, lightGray).mean
    o.contrastDarkGray = S({ light: { contrast: 100 } }, darkGray).mean - S({}, darkGray).mean
    o.contrastLightGray = S({ light: { contrast: 100 } }, lightGray).mean - S({}, lightGray).mean
    o.highlightsDownSky = S({ light: { highlights: -100 } }, sun).mean - S({}, sun).mean
    o.highlightsDownDark = Math.abs(S({ light: { highlights: -100 } }, dark).mean - S({}, dark).mean)
    o.highlightsUpSky = S({ light: { highlights: 100 } }, sky).mean - S({}, sky).mean
    o.shadowsUpDark = S({ light: { shadows: 100 } }, dark).mean - S({}, dark).mean
    o.shadowsUpSun = Math.abs(S({ light: { shadows: 100 } }, sun).mean - S({}, sun).mean)
    o.shadowsDownDark = S({ light: { shadows: -100 } }, dark).mean - S({}, dark).mean
    o.whitesUp = S({ light: { whites: 100 } }, sky).mean - S({}, sky).mean
    o.whitesDown = S({ light: { whites: -100 } }, sun).mean - S({}, sun).mean
    o.blacksUp = S({ light: { blacks: 100 } }, dark).mean - S({}, dark).mean
    o.blacksDown = S({ light: { blacks: -100 } }, dark).mean - S({}, dark).mean
    o.blacksUpSun = Math.abs(S({ light: { blacks: 100 } }, sun).mean - S({}, sun).mean)
    o.vibranceUpGrass = S({ presence: { vibrance: 100 } }, grass).sat / S({}, grass).sat
    o.vibranceUpSkin = S({ presence: { vibrance: 100 } }, skin).sat / S({}, skin).sat
    o.vibranceUpRed = S({ presence: { vibrance: 100 } }, redBox).sat / S({}, redBox).sat
    o.vibranceDown = S({ presence: { vibrance: -100 } }).sat / base.sat
    o.saturationUp = S({ presence: { saturation: 100 } }).sat / base.sat
    o.saturationZero = S({ presence: { saturation: -100 } }).sat
    const warm = S({ wb: { temp: 50 } })
    const cool = S({ wb: { temp: -50 } })
    o.tempWarm = warm.r - warm.b - (base.r - base.b)
    o.tempCool = cool.r - cool.b - (base.r - base.b)
    o.tempLumaShift = Math.abs(warm.mean - base.mean)
    const mag = S({ wb: { tint: 50 } })
    o.tintMagenta = (mag.r + mag.b) / 2 - mag.g - ((base.r + base.b) / 2 - base.g)
    o.hslBlueSatSky = S({ hsl: { sat: z8(5, -100) } }, sky).sat / S({}, sky).sat
    o.hslBlueSatGrass = S({ hsl: { sat: z8(5, -100) } }, grass).sat / S({}, grass).sat
    o.hslBlueLumSky = S({ hsl: { lum: z8(5, -100) } }, sky).mean - S({}, sky).mean
    const gh = S({ hsl: { hue: z8(3, -100) } }, grass)
    const g0 = S({}, grass)
    o.hslGreenHueTowardYellow = gh.r - gh.g - (g0.r - g0.g)
    o.monoSat = S({ mono: { on: true } }).sat
    o.monoBlueMixSky = S({ mono: { on: true, mix: z8(5, -100) } }, sky).mean - S({ mono: { on: true } }, sky).mean
    const gr = S({ grading: { shadows: { h: 220, s: 60, l: 0 } } }, dark)
    const gr0 = S({}, dark)
    o.gradeShadowBlue = gr.b - gr.r - (gr0.b - gr0.r)
    const grs = S({ grading: { shadows: { h: 220, s: 60, l: 0 } } }, sun)
    const grs0 = S({}, sun)
    o.gradeShadowLeavesSun = Math.abs(grs.b - grs.r - (grs0.b - grs0.r))
    o.fadeMin = S({ effects: { fade: 100 } }).min - base.min
    const corner: [number, number, number, number] = [0, 0, 0.06, 0.06]
    const center: [number, number, number, number] = [0.45, 0.45, 0.55, 0.55]
    o.vignetteCorner = S({ effects: { vignette: -100 } }, corner).mean / S({}, corner).mean
    o.vignetteCenter = Math.abs(S({ effects: { vignette: -100 } }, center).mean - S({}, center).mean)
    o.vignetteBright = S({ effects: { vignette: 100 } }, corner).mean - S({}, corner).mean
    const ring: [number, number, number, number] = [0.66, 0.02, 0.9, 0.34]
    o.glow = S({ effects: { glow: 100 } }, ring).mean - S({}, ring).mean
    const hal = S({ effects: { halation: 100 } }, ring)
    const hal0 = S({}, ring)
    o.halationRed = hal.r - hal.b - (hal0.r - hal0.b)
    o.curveUp = S({ curve: { rgb: [[0, 0], [0.5, 0.65], [1, 1]] } }).mean - base.mean
    const cb = S({ curve: { b: [[0, 0], [0.5, 0.35], [1, 1]] } })
    o.curveBlueDown = cb.b - base.b
    o.curveBlueLeavesRed = Math.abs(cb.r - base.r)

    // 100% 로 보는 결(잔결 · 선명 · 그레인 · 명료도)
    const F = (patch = {}, rect: [number, number, number, number] = grass, step = 1) => E.fineContrast(E.thumb(patch, 8192), rect, step)
    const f0 = F()
    o.textureUp = F({ presence: { texture: 100 } }) / f0
    o.textureDown = F({ presence: { texture: -100 } }) / f0
    o.sharpenUp = F({ detail: { sharpen: 100 } }) / f0
    o.clarityUp = F({ presence: { clarity: 100 } }, grass, 12) / F({}, grass, 12)
    o.clarityDown = F({ presence: { clarity: -100 } }, grass, 12) / F({}, grass, 12)
    const flatMid: [number, number, number, number] = [0.862, 0.87, 0.878, 0.93]
    const flatDark: [number, number, number, number] = [0.926, 0.87, 0.942, 0.93]
    o.grainMid = F({ effects: { grain: 60 } }, flatMid) - F({}, flatMid)
    o.grainDark = F({ effects: { grain: 60 } }, flatDark) - F({}, flatDark)
    const gm = E.stats(E.thumb({ effects: { grain: 60 } }, 8192), flatMid)
    o.grainMeanShift = Math.abs(gm.mean - E.stats(E.thumb({}, 8192), flatMid).mean)
    o.grainStd100 = E.stats(E.thumb({ effects: { grain: 100, grainSize: 60 } }, 8192), flatMid).std
    // 알갱이는 화소 노이즈가 아니라 덩어리: 이웃 화소끼리 닮았다(자기상관 > 0)
    {
      const d = E.thumb({ effects: { grain: 100, grainSize: 60 }, mono: { on: true } }, 8192)
      const x0 = Math.floor(flatMid[0] * d.width)
      const y0 = Math.floor(flatMid[1] * d.height)
      const x1 = Math.floor(flatMid[2] * d.width)
      const y1 = Math.floor(flatMid[3] * d.height)
      let m = 0
      let n = 0
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { m += d.data[(y * d.width + x) * 4]; n++ }
      m /= n
      let c0 = 0
      let c1 = 0
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1 - 1; x++) {
          const a = d.data[(y * d.width + x) * 4] - m
          const b = d.data[(y * d.width + x + 1) * 4] - m
          c0 += a * a
          c1 += a * b
        }
      o.grainNeighborCorr = c1 / c0
    }
    // 축소 화면에서는 그레인이 약해진다
    o.grainSmallView = E.fineContrast(E.thumb({ effects: { grain: 60 } }, 300), flatMid) - E.fineContrast(E.thumb({}, 300), flatMid)

    await E.load(HAZE)
    const hz: [number, number, number, number] = [0.15, 0.45, 0.85, 0.8]
    const h0 = S({}, hz)
    const h1 = S({ presence: { dehaze: 100 } }, hz)
    const h2 = S({ presence: { dehaze: -60 } }, hz)
    o.dehazeStd = h1.std / h0.std
    o.dehazeSat = h1.sat / h0.sat
    o.hazeAddStd = h2.std / h0.std
    await E.load(NOISY)
    const flat: [number, number, number, number] = [0.3, 0.02, 0.9, 0.12]
    o.noiseDown = F({ detail: { noise: 80 } }, flat) / F({}, flat)
    o.noiseMid = F({ detail: { noise: 35 } }, flat) / F({}, flat)
    // 경계는 남는다: 줄무늬(대비 50%)의 폭이 그대로
    const lines: [number, number, number, number] = [0.3, 0.65, 0.9, 0.95]
    o.noiseKeepsEdges = E.stats(E.thumb({ detail: { noise: 80 } }, 8192), lines).std / E.stats(E.thumb({}, 8192), lines).std
    o.colorNoiseDown = E.chromaNoise(E.thumb({ detail: { colorNoise: 100 } }, 8192), flat) / E.chromaNoise(E.thumb({}, 8192), flat)
    // 색 경계는 번지지 않는다: 색 막대 바로 옆 회색의 채도가 그대로
    const beside: [number, number, number, number] = [0.105, 0.2, 0.115, 0.4]
    o.colorNoiseBleed = E.stats(E.thumb({ detail: { noise: 100, colorNoise: 100 } }, 8192), beside).sat - E.stats(E.thumb({}, 8192), beside).sat
    await E.load(BACKLIT)
    // 띠(halo) 검사: 능선 바로 위 하늘 띠와 더 위 하늘의 밝기 차이가 하이라이트 −100 에서 커지지 않아야 한다
    const band = (patch = {}) => {
      const d = E.thumb(patch, 8192)
      // x=0.30 부근 능선은 y≈0.47 — 그 위 얇은 띠와 멀리 떨어진 띠
      const near = E.stats(d, [0.2, 0.4, 0.3, 0.43])
      const far = E.stats(d, [0.2, 0.25, 0.3, 0.33])
      return near.mean - far.mean
    }
    o.haloBase = band()
    o.haloHighlights = band({ light: { highlights: -100 } })
    o.haloShadows = band({ light: { shadows: 100 } })
    const skyTex: [number, number, number, number] = [0.05, 0.1, 0.55, 0.38]
    o.skyTextureGain = E.fineContrast(E.thumb({ light: { highlights: -100 } }, 8192), skyTex, 8) / E.fineContrast(E.thumb({}, 8192), skyTex, 8)
    const ground: [number, number, number, number] = [0.05, 0.7, 0.2, 0.95]
    const gs0 = E.stats(E.thumb({}, 8192), ground)
    const gs1 = E.stats(E.thumb({ light: { shadows: 100 } }, 8192), ground)
    o.shadowsLift = gs1.mean - gs0.mean
    // 회색으로 뜨지 않는다: 밝기에 견준 결(상대 대비)이 줄지 않는다
    o.shadowsRelContrast = gs1.std / gs1.mean / (gs0.std / gs0.mean)
    // 검정은 검정으로 남는다 · 매끈한 띠는 순서가 뒤집히지 않는다
    E.loadPixels(512, 64, (x, y) => (y < 16 ? [0, 0, 0] : [x >> 1, x >> 1, x >> 1]))
    const lifted = E.thumb({ light: { shadows: 100, highlights: -100 } }, 8192)
    o.blackStays = E.stats(lifted, [0, 0, 1, 0.1]).max
    let inversions = 0
    let prev = -1
    for (let x = 0; x < 512; x += 2) {
      const v = lifted.data[(40 * 512 + x) * 4]
      if (v < prev - 1) inversions++
      prev = v
    }
    o.rampInversions = inversions
    return o
  }

  // ③ 타일 내보내기 = 한 장 그리기
  async function tiles() {
    E.boot({ tile: 256 })
    await E.load(SCENE)
    const rich = {
      light: { exposure: 0.2, contrast: 25, highlights: -60, shadows: 50, whites: 10, blacks: -10 },
      presence: { texture: 30, clarity: 30, dehaze: 15, vibrance: 30, saturation: 5 },
      wb: { temp: 8, tint: -4 },
      hsl: { sat: z8(5, 20), hue: z8(3, 10), lum: z8(0, 10) },
      grading: { shadows: { h: 210, s: 20, l: 0 }, highlights: { h: 45, s: 20, l: 0 } },
      curve: { rgb: [[0, 0.02], [0.5, 0.52], [1, 0.98]] as [number, number][] },
      detail: { sharpen: 60, noise: 20, colorNoise: 20 },
      effects: { grain: 40, vignette: -40, glow: 40, halation: 30, fade: 10 },
      masks: [mask({ x0: 0.4, y0: 0.6, rx: 0.3, ry: 0.3 }, { exposure: 0.5, saturation: 20, clarity: 20 })],
    }
    const single = E.thumb(rich, 8192)
    const tiled = await E.full(rich)
    const plain = E.diff(await E.full({}), E.thumb({}, 8192))
    const r = { rich: E.diff(tiled, single), plain, size: [tiled.width, tiled.height], tiles: Math.ceil(tiled.width / 256) * Math.ceil(tiled.height / 256) }
    // 줄여 내보내기
    const small = await E.full(rich, 700)
    const small1 = E.thumb(rich, 700)
    E.boot()
    return { ...r, small: E.diff(small, small1), smallSize: [small.width, small.height] }
  }

  // ④ 기하
  async function geometry() {
    await E.load(SCENE)
    const orig = E.original as ImageData
    const W = orig.width
    const H = orig.height
    const def = defaultParams().geometry
    // 기대 그림: 결과 화소 가운데를 원본으로 옮겨 가장 가까운 화소
    const expect = (geo: Geometry): ImageData => {
      const o = outputSize(geo, W, H)
      const out = new ImageData(o.width, o.height)
      for (let y = 0; y < o.height; y++)
        for (let x = 0; x < o.width; x++) {
          const s = orientedToSource(geo, outputToOriented(geo, W, H, { x: (x + 0.5) / o.width, y: (y + 0.5) / o.height }))
          const sx = Math.min(W - 1, Math.max(0, Math.floor(s.x * W)))
          const sy = Math.min(H - 1, Math.max(0, Math.floor(s.y * H)))
          const i = (y * o.width + x) * 4
          const j = (sy * W + sx) * 4
          out.data[i] = orig.data[j]
          out.data[i + 1] = orig.data[j + 1]
          out.data[i + 2] = orig.data[j + 2]
          out.data[i + 3] = 255
        }
      return out
    }
    const cases: Record<string, Geometry> = {
      rot1: { ...def, rotate90: 1 },
      rot2: { ...def, rotate90: 2 },
      rot3: { ...def, rotate90: 3 },
      flipH: { ...def, flipH: true },
      flipV: { ...def, flipV: true },
      rot1flipH: { ...def, rotate90: 1, flipH: true },
      crop: { ...def, crop: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } },
      rot3crop: { ...def, rotate90: 3, flipV: true, crop: { x: 0.25, y: 0.5, w: 0.5, h: 0.25 } },
    }
    const out: Record<string, unknown> = {}
    for (const [name, geo] of Object.entries(cases)) {
      const got = E.thumb({ geometry: geo }, 8192)
      out[name] = { ...E.diff(got, expect(geo)), size: [got.width, got.height] }
    }
    // 기울임: 선형 빛 겹선형 기대값과 견준다
    const angle = 7
    const geoS: Geometry = { ...def, straighten: angle, crop: maxCrop(W, H, angle, null) }
    const o = outputSize(geoS, W, H)
    const got = E.thumb({ geometry: geoS }, 8192)
    const lin = new Float32Array(256)
    for (let i = 0; i < 256; i++) lin[i] = srgbToLinear(i / 255)
    let sum = 0
    let mx = 0
    let n = 0
    let alphaMin = 255
    for (let y = 0; y < o.height; y += 3)
      for (let x = 0; x < o.width; x += 3) {
        const s = orientedToSource(geoS, outputToOriented(geoS, W, H, { x: (x + 0.5) / o.width, y: (y + 0.5) / o.height }))
        const fx = Math.min(W - 1.001, Math.max(0, s.x * W - 0.5))
        const fy = Math.min(H - 1.001, Math.max(0, s.y * H - 0.5))
        const x0 = Math.floor(fx)
        const y0 = Math.floor(fy)
        const tx = fx - x0
        const ty = fy - y0
        const i = (y * o.width + x) * 4
        alphaMin = Math.min(alphaMin, got.data[i + 3])
        for (let c = 0; c < 3; c++) {
          const p = (xx: number, yy: number): number => lin[orig.data[(yy * W + xx) * 4 + c]]
          const v = (p(x0, y0) * (1 - tx) + p(x0 + 1, y0) * tx) * (1 - ty) + (p(x0, y0 + 1) * (1 - tx) + p(x0 + 1, y0 + 1) * tx) * ty
          const e = Math.abs(Math.round(linearToSrgb(v) * 255) - got.data[i + c])
          sum += e
          if (e > mx) mx = e
          n++
        }
      }
    out.straighten = { mean: sum / n, max: mx, alphaMin, size: [got.width, got.height] }
    // 자르기 화면: 그림 밖은 투명
    const geoB: Geometry = { ...def, straighten: 15, crop: rotatedBounds(W, H, 15) }
    const b = E.thumb({ geometry: geoB }, 600)
    const a = (x: number, y: number): number => b.data[(Math.floor(y * (b.height - 1)) * b.width + Math.floor(x * (b.width - 1))) * 4 + 3]
    out.bounds = { corner: a(0.005, 0.005), center: a(0.5, 0.5), size: [b.width, b.height] }
    out.outputSize = E.R.outputSize()
    return out
  }

  // ⑤ 선형 16비트 + 기본 톤
  function linear16() {
    E.loadLinear(1200, 800, 4, 2)
    const steps = (patch = {}): number[] => {
      const d = E.thumb(patch, 1200)
      return Array.from({ length: 16 }, (_, k) => Math.round(E.stats(d, [(k + 0.3) / 16, 0.03, (k + 0.7) / 16, 0.09]).mean * 255))
    }
    const scene = Array.from({ length: 16 }, (_, k) => Math.min(4, 0.18 * 2 ** (-4 + k * (8.5 / 15))))
    const cloud: [number, number, number, number] = [0.02, 0.15, 0.98, 0.52]
    const m = (patch = {}) => {
      const d = E.thumb(patch, 1200)
      const s = E.stats(d, cloud)
      return { mean: s.mean, std: s.std, fine: E.fineContrast(d, cloud, 4), clipHigh: s.clipHigh, max: s.max }
    }
    const an = E.R.readAnalysis(256)
    let mx = 0
    for (const v of an.data) if (v > mx) mx = v
    const ground: [number, number, number, number] = [0.02, 0.58, 0.98, 0.82]
    return {
      expect: scene.map((s) => Math.round(E.linearToSrgb(E.baseCurve(s, 4)) * 255)),
      standard: steps(),
      none: steps({ profile: { base: 'none' } }),
      exposureDown: steps({ light: { exposure: -2 } }),
      cloudDefault: m(),
      cloudExposureDown: m({ light: { exposure: -2 } }),
      cloudHighlightsDown: m({ light: { highlights: -100 } }),
      groundDefault: E.stats(E.thumb({}, 1200), ground).mean,
      groundShadowsUp: E.stats(E.thumb({ light: { shadows: 100 } }, 1200), ground).mean,
      analysisMax: mx,
      pick: E.R.sampleSource(15.5 / 16, 0.06),
    }
  }

  // 그 밖: 히스토그램 · 분석 · 스포이드 · LUT · 보기 깃발 · 미리보기가 화면을 안 건드림 · 유실 복구
  async function misc() {
    const out: Record<string, unknown> = {}
    await E.load(SCENE)
    const orig = E.original as ImageData
    // 히스토그램
    const h = E.R.readHistogram()
    let sumL = 0
    for (let i = 0; i < 256; i++) sumL += h.l[i]
    out.histogram = { total: h.total, sumL, clipLow: h.clipLow, clipHigh: h.clipHigh, mean: h.l.reduce((a, c, i) => a + c * i, 0) / h.total / 255, expectMean: E.stats(orig).mean }
    // 분석 그림: 선형 평균이 원본과 같다
    const an = E.R.readAnalysis(256)
    let am = 0
    for (let i = 0; i < an.data.length; i++) am += an.data[i]
    am /= an.data.length
    let om = 0
    for (let i = 0; i < orig.data.length; i += 4) om += srgbToLinear(orig.data[i] / 255) + srgbToLinear(orig.data[i + 1] / 255) + srgbToLinear(orig.data[i + 2] / 255)
    om /= (orig.data.length / 4) * 3
    out.analysis = { width: an.width, height: an.height, mean: am, expect: om }
    // 스포이드: 회색 조각(방향 잡은 좌표)
    const px = orig.data.slice((Math.floor(0.9 * orig.height) * orig.width + Math.floor(0.87 * orig.width)) * 4, (Math.floor(0.9 * orig.height) * orig.width + Math.floor(0.87 * orig.width)) * 4 + 3)
    out.pick = { got: E.R.sampleSource(0.87, 0.9), expect: [srgbToLinear(px[0] / 255), srgbToLinear(px[1] / 255), srgbToLinear(px[2] / 255)] }
    // 돌린 상태에서도 방향 잡은 좌표로 집는다
    E.R.setParams(E.resolve({ geometry: { rotate90: 1 } }))
    out.pickRotated = E.R.sampleSource(1 - 0.9, 0.87)
    E.R.setParams(E.resolve())
    // LUT: 항등은 그대로, 뒤집기는 뒤집힌다
    E.R.setLut(E.identityLut(17))
    const lutOn = { lut: { id: 'test', strength: 100 } }
    out.lutIdentity = E.diff(E.thumb(lutOn, 600), E.thumb({}, 600))
    E.R.setLut(E.identityLut(9, (r, g, b) => [1 - r, 1 - g, 1 - b]))
    const inv = E.thumb(lutOn, 600)
    const plain = E.thumb({}, 600)
    let invErr = 0
    for (let i = 0; i < inv.data.length; i += 4) for (let c = 0; c < 3; c++) invErr = Math.max(invErr, Math.abs(inv.data[i + c] - (255 - plain.data[i + c])))
    out.lutInvertMax = invErr
    out.lutHalf = E.stats(E.thumb({ lut: { id: 'test', strength: 50 } }, 600)).std
    E.R.setLut(null)
    out.lutOff = E.diff(E.thumb(lutOn, 600), plain).max

    // 화면: 맞춤으로 그린 것 = 같은 크기 미리보기
    const view = { width: 900, height: 600 }
    const fit = E.fitScale(view)
    const edit = { light: { exposure: 0.7, contrast: 40 }, presence: { vibrance: 40 } }
    E.frame(edit, { ...view, scale: fit })
    const screen = E.grab()
    out.screenVsThumb = E.diff(screen, E.thumb(edit, 900))
    // 미리보기 · 히스토그램을 그려도 화면 상태는 그대로
    E.thumb({ mono: { on: true }, effects: { glow: 50 } }, 200)
    E.R.readHistogram()
    E.R.renderNow()
    out.thumbKeepsScreen = E.diff(E.grab(), screen).max
    // 보정 전
    E.frame(null, { ...view, scale: fit }, { before: true })
    out.before = E.diff(E.grab(), E.thumb({}, 900))
    // 나눠 보기: 왼쪽은 전, 오른쪽은 후
    E.frame(null, { ...view, scale: fit }, { split: 0.4 })
    const sp = E.grab()
    const beforeImg = E.thumb({}, 900)
    const part = (img: ImageData, x0: number, x1: number): ImageData => {
      const c = new OffscreenCanvas(img.width, img.height)
      const ctx = c.getContext('2d') as OffscreenCanvasRenderingContext2D
      ctx.putImageData(img, 0, 0)
      return ctx.getImageData(x0, 0, x1 - x0, img.height)
    }
    out.splitLeft = E.diff(part(sp, 0, 360), part(beforeImg, 0, 360)).max
    out.splitRight = E.diff(part(sp, 360, 900), part(screen, 360, 900)).max
    // 넘침 경고: 해는 빨강, 검정 조각은 파랑
    E.frame({}, { ...view, scale: fit }, { clipWarn: true })
    const cw = E.grab()
    const at = (img: ImageData, u: number, v: number): number[] => Array.from(img.data.slice((Math.floor(v * img.height) * img.width + Math.floor(u * img.width)) * 4, (Math.floor(v * img.height) * img.width + Math.floor(u * img.width)) * 4 + 3))
    out.clipSun = at(cw, 0.78, 0.18)
    out.clipMid = at(cw, 0.5, 0.5)
    E.frame({ light: { blacks: -100, contrast: 100 } }, { ...view, scale: fit }, { clipWarn: true })
    out.clipBlack = at(E.grab(), 0.937, 0.9)
    // 부분 보정 범위 겹쳐 보기
    const mk = [mask({ id: 'k', x0: 0.3, y0: 0.3, rx: 0.15, ry: 0.15 }, {})]
    E.frame({ masks: mk }, { ...view, scale: fit }, { maskOverlay: 'k' })
    const ov = E.grab()
    E.frame({ masks: mk }, { ...view, scale: fit }, {})
    const noOv = E.grab()
    out.overlayInside = at(ov, 0.3, 0.3)[0] - at(noOv, 0.3, 0.3)[0]
    out.overlayOutside = Math.abs(at(ov, 0.8, 0.8)[0] - at(noOv, 0.8, 0.8)[0])
    // 100% 보기: 화면 화소 = 원본 화소
    E.frame({}, { ...view, scale: 1, cx: 0.5, cy: 0.5 })
    const one = E.grab()
    const ox = Math.round(0.5 * orig.width - view.width / 2)
    const oy = Math.round(0.5 * orig.height - view.height / 2)
    const c = new OffscreenCanvas(orig.width, orig.height)
    const cx = c.getContext('2d') as OffscreenCanvasRenderingContext2D
    cx.putImageData(orig, 0, 0)
    out.view100 = E.diff(one, cx.getImageData(ox, oy, view.width, view.height))
    // 확대 · 그림 밖은 투명
    E.frame({}, { ...view, scale: 0.2, cx: 0.5, cy: 0.5 })
    const tiny = E.grab()
    out.outsideAlpha = tiny.data[3]
    out.insideAlpha = tiny.data[(300 * 900 + 450) * 4 + 3]

    // 컨텍스트 유실 → 복구 뒤 같은 그림
    const gl = E.R.canvas.getContext('webgl2') as WebGL2RenderingContext
    const ext = gl.getExtension('WEBGL_lose_context')
    if (ext) {
      const beforeLoss = E.thumb(edit, 400)
      ext.loseContext()
      await new Promise((r) => setTimeout(r, 50))
      const during = E.thumb(edit, 400)
      ext.restoreContext()
      await new Promise((r) => setTimeout(r, 300))
      const after = E.thumb(edit, 400)
      out.contextLoss = { duringSize: [during.width, during.height], restored: E.diff(after, beforeLoss), hasImage: E.R.hasImage() }
    } else out.contextLoss = null
    return out
  }

  // ⑦ 큰 16비트 원본: 줄인 판을 먼저 올리고 온 크기는 뒤에서 — 그 사이에도 쓸 수 있고, 다 올라오면 한 번에 올린 것과 같다
  async function deferred() {
    const W = 3000
    const H = 2000
    const hs = { light: { shadows: 40, highlights: -40 } }
    const anMean = (a: { data: Float32Array }): number => a.data.reduce((x, y) => x + y, 0) / a.data.length
    // 기준: 한 번에 올리기
    E.boot({ syncUpload: true })
    const syncLoad = E.loadLinear(W, H, 4, 2)
    const sync = { fit: E.thumb({}, 600), fitHs: E.thumb(hs, 600), full: E.thumb(hs, 3000), an: E.R.readAnalysis(256), exp: await E.full(hs, 1500) }
    const out: Record<string, unknown> = { syncMs: syncLoad.ms }
    for (const prepared of [false, true]) {
      E.boot()
      const ld = E.loadLinear(W, H, 4, 2, prepared)
      const readyAtOnce = E.R.sourceReady()
      // 올라오는 동안: 맞춤 화면 · 분석은 이미 쓸 만하다
      const early = { fit: E.thumb({}, 600), fitHs: E.thumb(hs, 600), an: E.R.readAnalysis(256) }
      // 내보내기는 온 크기를 기다렸다가 그린다
      const exp = await E.full(hs, 1500)
      const readyAfterExport = E.R.sourceReady()
      await E.whenReady()
      const late = { fit: E.thumb({}, 600), fitHs: E.thumb(hs, 600), full: E.thumb(hs, 3000), an: E.R.readAnalysis(256) }
      out[prepared ? 'prepared' : 'plain'] = {
        setImageMs: ld.ms,
        prepareMs: ld.prepareMs,
        timings: { ...E.R.timings },
        readyAtOnce,
        readyAfterExport,
        earlyFit: E.diff(early.fit, sync.fit),
        earlyFitHs: E.diff(early.fitHs, sync.fitHs),
        earlyAnalysis: Math.abs(anMean(early.an) - anMean(sync.an)) / anMean(sync.an),
        analysisSize: [early.an.width, early.an.height, sync.an.width, sync.an.height],
        lateFit: E.diff(late.fit, sync.fit),
        lateFitHs: E.diff(late.fitHs, sync.fitHs),
        lateFull: E.diff(late.full, sync.full),
        exportVsSync: E.diff(exp, sync.exp),
        exportSize: [exp.width, exp.height],
      }
    }
    // 올리는 도중에 다른 그림을 올려도 탈이 없다
    E.boot()
    E.loadLinear(W, H, 4, 2)
    E.loadLinear(1200, 800, 4, 2)
    out.replacedReady = E.R.sourceReady()
    out.replacedSize = E.R.sourceSize()
    out.replacedThumb = E.stats(E.thumb({}, 300)).mean
    E.boot()
    return out
  }

  // ⑧ 끄는 동안 가볍게: 프레임이 느린 기기(여기 소프트웨어 GL)에서만 줄여 그리고, 놓으면 제 해상도
  async function interactive() {
    const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
    const patch = (i: number) => ({ light: { exposure: 0.02 * i, contrast: 20 }, detail: { sharpen: 40, noise: 30, colorNoise: 20 } })
    const out: Record<string, unknown> = {}
    // 빠른 프레임(아주 작은 화면)은 끄는 중에도 제 해상도
    E.boot()
    await E.loadBig(SCENE, 3000, 2000)
    const tiny = { width: 96, height: 64, scale: 1 }
    for (let i = 0; i < 4; i++) {
      E.frame(patch(i), tiny)
      await wait(30)
    }
    E.R.setInteractive(true)
    E.frame(patch(5), tiny)
    out.fast = E.R.interactiveState()
    E.R.setInteractive(false)
    // 느린 프레임(큰 화면 100%)
    E.boot()
    await E.loadBig(SCENE, 3000, 2000)
    const view = { width: 1200, height: 800, scale: 1 }
    const fullMs = [E.frame(patch(0), view), E.frame(patch(0), view)]
    const fullShot = E.grab()
    await wait(60)
    out.measured = E.R.interactiveState()
    E.R.setInteractive(true)
    const lowMs: number[] = []
    for (let i = 1; i <= 4; i++) {
      lowMs.push(E.frame(patch(i), view))
      await wait(30)
    }
    out.during = E.R.interactiveState()
    E.frame(patch(0), view)
    out.lowVsFull = E.diff(E.grab(), fullShot)
    // 끄다 멈추면 저절로 제 해상도로 다시 그린다
    await wait(700)
    out.settled = E.R.interactiveState()
    // 놓으면 제 해상도
    E.frame(patch(1), view)
    out.draggingAgain = E.R.interactiveState()
    E.R.setInteractive(false)
    await wait(700)
    out.released = E.R.interactiveState()
    E.frame(patch(0), view)
    out.againVsFull = E.diff(E.grab(), fullShot)
    out.fullMs = fullMs
    out.lowMs = lowMs
    E.boot()
    return out
  }

  // 실수 판이 없는 기기 흉내
  async function noFloat() {
    const b = E.boot({ forceNoFloat: true })
    await E.load(SCENE)
    const orig = E.original as ImageData
    const out: Record<string, unknown> = { caps: b.caps }
    out.identity = E.diff(E.thumb({}, 8192), orig)
    const S = (patch = {}) => E.stats(E.thumb(patch, 360))
    const base = S()
    out.exposure = S({ light: { exposure: 1 } }).mean - base.mean
    out.shadows = S({ light: { shadows: 100 } }).mean - base.mean
    out.glow = S({ effects: { glow: 100 } }).mean - base.mean
    out.texture = E.fineContrast(E.thumb({ presence: { texture: 100 } }, 8192), [0.05, 0.82, 0.3, 0.95]) / E.fineContrast(E.thumb({}, 8192), [0.05, 0.82, 0.3, 0.95])
    const an = E.R.readAnalysis(128)
    let am = 0
    for (let i = 0; i < an.data.length; i++) am += an.data[i]
    out.analysisMean = am / an.data.length
    E.loadLinear(600, 400, 4, 2)
    const d = E.thumb({}, 600)
    out.linearSteps = Array.from({ length: 16 }, (_, k) => Math.round(E.stats(d, [(k + 0.3) / 16, 0.03, (k + 0.7) / 16, 0.09]).mean * 255))
    const an2 = E.R.readAnalysis(128)
    let mx = 0
    for (const v of an2.data) if (v > mx) mx = v
    out.linearAnalysisMax = mx
    out.linearExposureDown = E.fineContrast(E.thumb({ light: { exposure: -2 } }, 600), [0.02, 0.15, 0.98, 0.52], 4) / E.fineContrast(d, [0.02, 0.15, 0.98, 0.52], 4)
    E.boot()
    return out
  }

  // ⑥ 속도
  async function perf(w = 6000, h = 4000) {
    const out: Record<string, unknown> = {}
    out.renderer = E.boot().renderer
    const ld = await E.loadBig(SCENE, w, h)
    out.setImage = { ms: Math.round(ld.ms), ...Object.fromEntries(Object.entries(ld.timings).map(([k, v]) => [k, Math.round(v)])) }
    const view = { width: 1600, height: 1000 }
    const fit = E.fitScale(view)
    const med = (a: number[]): number => a.slice().sort((x, y) => x - y)[a.length >> 1]
    const run = (label: string, patch: (i: number) => object, scale: number, n = 7): void => {
      const ts: number[] = []
      for (let i = 0; i < n; i++) ts.push(E.frame(patch(i), { ...view, scale }))
      out[label] = { first: Math.round(ts[0]), median: Math.round(med(ts.slice(1))) }
    }
    run('fit_exposure', (i) => ({ light: { exposure: i * 0.05 } }), fit)
    run('fit_basic', (i) => ({ light: { exposure: 0.1, contrast: 20 + i, highlights: -40, shadows: 40, whites: 10, blacks: -10 }, presence: { clarity: 20, vibrance: 30, dehaze: 10, texture: 20 }, wb: { temp: 10 } }), fit)
    run('fit_look', (i) => ({ light: { contrast: 20 + i, highlights: -40, shadows: 40 }, presence: { vibrance: 30 }, hsl: { sat: z8(5, -20) }, grading: { shadows: { h: 200, s: 20, l: 0 } }, curve: { rgb: [[0, 0.03], [0.5, 0.52], [1, 0.97]] }, effects: { grain: 30, vignette: -30, fade: 20, glow: 30 } }), fit)
    run('100_exposure', (i) => ({ light: { exposure: i * 0.05 } }), 1)
    run('100_basic', (i) => ({ light: { exposure: 0.1, contrast: 20 + i, highlights: -40, shadows: 40 }, presence: { clarity: 20, vibrance: 30, texture: 20 } }), 1)
    run('100_detail', (i) => ({ light: { contrast: i }, detail: { sharpen: 60, noise: 30, colorNoise: 30 } }), 1)
    // 필터 미리보기 50장(첫 장은 셰이더를 만드는 시간이 든다 — 따로 잰다)
    let t = performance.now()
    E.thumb({ presence: { vibrance: 1 } }, 160)
    out.thumbFirst = Math.round(performance.now() - t)
    t = performance.now()
    for (let i = 0; i < 50; i++) E.thumb({ light: { contrast: i, shadows: i }, presence: { vibrance: i }, effects: { fade: i % 30, grain: i % 20 } }, 160)
    out.thumb50 = Math.round(performance.now() - t)
    t = performance.now()
    E.R.readHistogram()
    out.histogram = Math.round(performance.now() - t)
    t = performance.now()
    let tilesDone = 0
    const c = await E.R.renderFull(E.resolve({ light: { contrast: 20, highlights: -40, shadows: 40 }, presence: { vibrance: 30 }, effects: { grain: 20 } }), { onProgress: () => tilesDone++ })
    out.renderFull = { ms: Math.round(performance.now() - t), size: [c.width, c.height], tiles: tilesDone }
    // 취소
    const ac = new AbortController()
    let err = ''
    try {
      await E.R.renderFull(E.resolve({}), { signal: ac.signal, onProgress: () => ac.abort() })
    } catch (e) {
      err = (e as Error).name
    }
    out.abort = err
    return out
  }

  // 눈으로 볼 그림 모음(tests/out/engine/ 에 저장)
  async function shots(): Promise<Record<string, string>> {
    const out: Record<string, string> = {}
    const L = (highlights = 0, shadows = 0, exposure = 0) => ({ light: { highlights, shadows, exposure } })
    await E.load(BACKLIT)
    out['sheet-hs'] = E.sheet([
      { label: '기본' },
      { label: '하이라이트 -100', patch: L(-100) },
      { label: '하이라이트 -50', patch: L(-50) },
      { label: '하이라이트 +100', patch: L(100) },
      { label: '섀도 +100', patch: L(0, 100) },
      { label: '섀도 +50', patch: L(0, 50) },
      { label: '섀도 -100', patch: L(0, -100) },
      { label: '하이라이트 -100 섀도 +100', patch: L(-100, 100) },
      { label: '노출 +1', patch: L(0, 0, 1) },
    ])
    const ridge: [number, number, number, number] = [0.5, 0.35, 0.42, 0.42]
    out['crop-hs'] = E.sheet(
      [
        { label: '기본 100%', crop: ridge },
        { label: '하이라이트 -100', patch: L(-100), crop: ridge },
        { label: '섀도 +100', patch: L(0, 100), crop: ridge },
        { label: '하이라이트 -100 섀도 +100', patch: L(-100, 100), crop: ridge },
      ],
      0,
      2,
    )
    await E.load(HAZE)
    out['sheet-haze'] = E.sheet([
      { label: '기본' },
      { label: '디헤이즈 +50', patch: { presence: { dehaze: 50 } } },
      { label: '디헤이즈 +100', patch: { presence: { dehaze: 100 } } },
      { label: '디헤이즈 -60', patch: { presence: { dehaze: -60 } } },
      { label: '명료도 +100', patch: { presence: { clarity: 100 } } },
      { label: '명료도 -100', patch: { presence: { clarity: -100 } } },
      { label: '대비 +100', patch: { light: { contrast: 100 } } },
      { label: '대비 -100', patch: { light: { contrast: -100 } } },
      { label: '잔결 +100', patch: { presence: { texture: 100 } } },
    ])
    await E.load(SCENE)
    out['sheet-color'] = E.sheet(
      [
        { label: '기본' },
        { label: '생동감 +100', patch: { presence: { vibrance: 100 } } },
        { label: '생동감 -100', patch: { presence: { vibrance: -100 } } },
        { label: '채도 +100', patch: { presence: { saturation: 100 } } },
        { label: '채도 -100', patch: { presence: { saturation: -100 } } },
        { label: '색온도 +50', patch: { wb: { temp: 50 } } },
        { label: '색온도 -50', patch: { wb: { temp: -50 } } },
        { label: '색조 +50', patch: { wb: { tint: 50 } } },
        { label: '색조 -50', patch: { wb: { tint: -50 } } },
        { label: '화이트 +100', patch: { light: { whites: 100 } } },
        { label: '화이트 -100', patch: { light: { whites: -100 } } },
        { label: '블랙 +100', patch: { light: { blacks: 100 } } },
        { label: '블랙 -100', patch: { light: { blacks: -100 } } },
        { label: '노출 +2', patch: { light: { exposure: 2 } } },
        { label: '노출 -2', patch: { light: { exposure: -2 } } },
      ],
      380,
      3,
    )
    out['sheet-fx'] = E.sheet([
      { label: '기본' },
      { label: '비네팅 -100', patch: { effects: { vignette: -100 } } },
      { label: '비네팅 -50 중간 20 부드러움 20', patch: { effects: { vignette: -50, vignetteMid: 20, vignetteFeather: 20 } } },
      { label: '비네팅 +100', patch: { effects: { vignette: 100 } } },
      { label: '비네팅 -70 둥글기 +100', patch: { effects: { vignette: -70, vignetteRound: 100 } } },
      { label: '비네팅 -70 둥글기 -100', patch: { effects: { vignette: -70, vignetteRound: -100 } } },
      { label: '글로우 100', patch: { effects: { glow: 100 } } },
      { label: '할레이션 100', patch: { effects: { halation: 100 } } },
      { label: '페이드 100', patch: { effects: { fade: 100 } } },
      { label: '그레인 50 (축소 화면)', patch: { effects: { grain: 50 } } },
      { label: '그레인 100 크기 100', patch: { effects: { grain: 100, grainSize: 100 } } },
      { label: '흑백', patch: { mono: { on: true } } },
    ])
    const face: [number, number, number, number] = [0.3, 0.55, 0.22, 0.22]
    const G = (grain: number, more = {}) => ({ effects: { grain, ...more } })
    out['crop-grain'] = E.sheet(
      [
        { label: '기본 100%', crop: face },
        { label: '그레인 25', patch: G(25), crop: face },
        { label: '그레인 50', patch: G(50), crop: face },
        { label: '그레인 100', patch: G(100), crop: face },
        { label: '그레인 50 크기 0', patch: G(50, { grainSize: 0 }), crop: face },
        { label: '그레인 50 크기 70', patch: G(50, { grainSize: 70 }), crop: face },
        { label: '그레인 50 거칠기 0', patch: G(50, { grainRough: 0 }), crop: face },
        { label: '그레인 50 거칠기 100', patch: G(50, { grainRough: 100 }), crop: face },
        { label: '그레인 60 흑백', patch: { ...G(60), mono: { on: true } }, crop: face },
      ],
      0,
      3,
    )
    out['sheet-hsl'] = E.sheet([
      { label: '기본' },
      { label: '파랑 색상 +100', patch: { hsl: { hue: z8(5, 100) } } },
      { label: '파랑 채도 -100', patch: { hsl: { sat: z8(5, -100) } } },
      { label: '파랑 밝기 -100', patch: { hsl: { lum: z8(5, -100) } } },
      { label: '초록 색상 -100', patch: { hsl: { hue: z8(3, -100) } } },
      { label: '초록 채도 +100', patch: { hsl: { sat: z8(3, 100) } } },
      { label: '빨강 밝기 +100', patch: { hsl: { lum: z8(0, 100) } } },
      { label: '흑백 붉은 필터(파랑 -100)', patch: { mono: { on: true, mix: [40, 20, 0, 0, -40, -100, -40, 0] } } },
      { label: '흑백 초록 +80', patch: { mono: { on: true, mix: z8(3, 80) } } },
      { label: '색 보정: 그림자 청록 · 밝은 곳 주황', patch: { grading: { shadows: { h: 200, s: 50, l: 0 }, highlights: { h: 40, s: 50, l: 0 } } } },
      { label: '색 보정: 세피아(흑백 + 전체)', patch: { mono: { on: true }, grading: { global: { h: 40, s: 35, l: 0 } } } },
      { label: '곡선 S + 파랑 채널', patch: { curve: { rgb: [[0, 0], [0.25, 0.17], [0.75, 0.83], [1, 1]], b: [[0, 0.08], [1, 0.92]] } } },
    ])
    out['sheet-mask'] = E.sheet(
      [
        { label: '기본' },
        { label: '선형(위→아래) 노출 -1.5', patch: { masks: [mask({ type: 'linear', x0: 0.5, y0: 0.1, x1: 0.5, y1: 0.6 }, { exposure: -1.5 })] } },
        { label: '원형 노출 +1 채도 +60', patch: { masks: [mask({ x0: 0.42, y0: 0.7, rx: 0.18, ry: 0.25, angle: 20, feather: 60 }, { exposure: 1, saturation: 60 })] } },
        { label: '원형 뒤집기 색온도 +60', patch: { masks: [mask({ invert: true, x0: 0.42, y0: 0.7, rx: 0.2, ry: 0.28, feather: 40 }, { exposure: -0.5, temp: 60 })] } },
      ],
      420,
      2,
    )
    await E.load(NOISY)
    const bars: [number, number, number, number] = [0.05, 0.1, 0.3, 0.3]
    const stripes: [number, number, number, number] = [0.3, 0.55, 0.3, 0.3]
    out['crop-detail'] = E.sheet(
      [
        { label: '기본 100%', crop: bars },
        { label: '노이즈 50', patch: { detail: { noise: 50 } }, crop: bars },
        { label: '노이즈 100 색 100', patch: { detail: { noise: 100, colorNoise: 100 } }, crop: bars },
        { label: '색 노이즈 100', patch: { detail: { colorNoise: 100 } }, crop: bars },
        { label: '선명 100', patch: { detail: { sharpen: 100 } }, crop: bars },
        { label: '선명 100 가장자리만 60', patch: { detail: { sharpen: 100, sharpenMasking: 60 } }, crop: bars },
        { label: '기본(줄무늬)', crop: stripes },
        { label: '선명 150 반경 2', patch: { detail: { sharpen: 150, sharpenRadius: 2 } }, crop: stripes },
        { label: '노이즈 60 + 선명 80', patch: { detail: { noise: 60, colorNoise: 60, sharpen: 80, sharpenMasking: 40 } }, crop: stripes },
      ],
      0,
      3,
    )
    E.loadLinear(1200, 800, 4, 2)
    out['sheet-linear'] = E.sheet([
      { label: '선형 16비트: 기본(표준 톤)' },
      { label: '톤 없음(none)', patch: { profile: { base: 'none' } } },
      { label: '노출 -2', patch: L(0, 0, -2) },
      { label: '하이라이트 -100', patch: L(-100) },
      { label: '섀도 +100', patch: L(0, 100) },
      { label: '하이라이트 -100 섀도 +100', patch: L(-100, 100) },
      { label: '노출 +1.5', patch: L(0, 0, 1.5) },
      { label: '색온도 +40', patch: { wb: { temp: 40 } } },
      { label: '대비 +60 생동감 +50', patch: { light: { contrast: 60 }, presence: { vibrance: 50 } } },
    ])
    // 화면 캔버스: 나눠 보기 + 넘침 경고
    await E.load(SCENE)
    const view = { width: 900, height: 600 }
    E.frame({ light: { exposure: 0.8, contrast: 40 }, presence: { vibrance: 50 } }, { ...view, scale: E.fitScale(view) * 0.9 }, { split: 0.5, clipWarn: true })
    out['screen-split-clip'] = E.toUrl(E.grab())
    return out
  }

  return { identity, directions, tiles, geometry, linear16, misc, deferred, interactive, noFloat, perf, shots, ...makePerspectiveSuite(E), ...makeSignedSuite(E) }
}
