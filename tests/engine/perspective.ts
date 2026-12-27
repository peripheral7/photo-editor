// 원근(사영 변환) 엔진 검사 — 브라우저에서 돌고 수치만 돌려준다(판정은 browser.test.ts)
import { defaultParams } from '../../src/core/defaults'
import { maxCrop, orientedSize, orientedToOutput, orientedToSource, outputSize, outputToOriented, rotatedBounds } from '../../src/core/geometry'
import type { Geometry, LocalMask } from '../../src/core/types'
import type { EngineApi } from './page'

const SCENE = '/tests/assets/scene.jpg'

type Rgb = [number, number, number]

// 느리게 변하는 무늬(겹선형 · 밉 평균이 식의 값과 거의 같다)
const smooth = (x: number, y: number): Rgb => [
  128 + 100 * Math.sin((2 * Math.PI * x) / 97) * Math.cos((2 * Math.PI * y) / 131),
  128 + 100 * Math.sin((2 * Math.PI * (x + y)) / 173),
  128 + 100 * Math.cos((2 * Math.PI * (x - 2 * y)) / 211),
]

const hash = (x: number, y: number): number => {
  let h = (x * 374761393 + y * 668265263) | 0
  h = (h ^ (h >>> 13)) * 1274126177
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}

const lumaStd = (d: ImageData, cx: number, cy: number, half: number): number => {
  let n = 0
  let sum = 0
  let sq = 0
  for (let y = Math.max(0, cy - half); y < Math.min(d.height, cy + half); y++)
    for (let x = Math.max(0, cx - half); x < Math.min(d.width, cx + half); x++) {
      const i = (y * d.width + x) * 4
      const v = 0.2126 * d.data[i] + 0.7152 * d.data[i + 1] + 0.0722 * d.data[i + 2]
      sum += v
      sq += v * v
      n++
    }
  const mean = sum / Math.max(1, n)
  return Math.sqrt(Math.max(0, sq / Math.max(1, n) - mean * mean))
}

// 불투명한 화소끼리의 색 차이 + 알파 차이(반투명 가장자리는 캔버스를 거치며 색이 뭉개져 색으로는 못 견준다)
const diffOpaque = (a: ImageData, b: ImageData): { max: number; mean: number; alphaDiff: number; opaque: number } => {
  if (a.width !== b.width || a.height !== b.height) return { max: 999, mean: 999, alphaDiff: 999, opaque: 0 }
  let mx = 0
  let sum = 0
  let n = 0
  let alphaDiff = 0
  for (let i = 0; i < a.data.length; i += 4) {
    alphaDiff = Math.max(alphaDiff, Math.abs(a.data[i + 3] - b.data[i + 3]))
    if (a.data[i + 3] !== 255 || b.data[i + 3] !== 255) continue
    for (let c = 0; c < 3; c++) {
      const e = Math.abs(a.data[i + c] - b.data[i + c])
      if (e > mx) mx = e
      sum += e
    }
    n++
  }
  return { max: mx, mean: sum / Math.max(1, n * 3), alphaDiff, opaque: n / (a.width * a.height) }
}

export function makePerspectiveSuite(E: EngineApi) {
  async function perspective() {
    const def = defaultParams().geometry
    const out: Record<string, unknown> = {}
    const W = 900
    const H = 600

    // ── 1. 느린 무늬: 결과 화소마다 core 식으로 구한 자리의 값과 견준다 ──
    E.loadPixels(W, H, (x, y) => smooth(x, y).map((v) => Math.round(v)) as Rgb)
    const oriOf = (g: Geometry) => orientedSize(g, W, H)
    const cases: Record<string, Geometry> = {
      vertical: { ...def, vertical: 14, crop: maxCrop(W, H, { straighten: 0, vertical: 14 }, null) },
      negative: { ...def, vertical: -22, crop: maxCrop(W, H, { straighten: 0, vertical: -22 }, 1) },
      horizontal: { ...def, horizontal: 18, straighten: -6, crop: maxCrop(W, H, { straighten: -6, horizontal: 18 }, null) },
      both: { ...def, vertical: 12, horizontal: -9, straighten: 5, crop: { x: 0.2, y: 0.22, w: 0.55, h: 0.5 } },
      turned: { ...def, rotate90: 1, flipH: true, vertical: -10, horizontal: 12, straighten: 4, crop: maxCrop(H, W, { straighten: 4, vertical: -10, horizontal: 12 }, null) },
      // 자르기 화면: 그림 전체가 보이고 밖은 투명
      bounds: { ...def, vertical: 20, horizontal: -15, straighten: -8, crop: rotatedBounds(W, H, { straighten: -8, vertical: 20, horizontal: -15 }) },
    }
    for (const [name, geo] of Object.entries(cases)) {
      const o = outputSize(geo, W, H)
      const ori = oriOf(geo)
      const got = E.thumb({ geometry: geo }, 8192)
      let sum = 0
      let mx = 0
      let n = 0
      let alphaBad = 0
      let insideN = 0
      let outsideN = 0
      for (let y = 0; y < o.height; y++)
        for (let x = 0; x < o.width; x++) {
          const q = outputToOriented(geo, W, H, { x: (x + 0.5) / o.width, y: (y + 0.5) / o.height })
          const i = (y * got.width + x) * 4
          // 그림 가장자리에서 이만큼(화소) 안쪽 · 바깥쪽만 본다
          const edge = Math.min(q.x, 1 - q.x) * ori.width
          const edgeY = Math.min(q.y, 1 - q.y) * ori.height
          const d = Math.min(edge, edgeY)
          if (d < -4) {
            outsideN++
            if (got.data[i + 3] !== 0) alphaBad++
            continue
          }
          if (d < 4) continue
          insideN++
          if (got.data[i + 3] !== 255) alphaBad++
          const s = orientedToSource(geo, q)
          const want = smooth(s.x * W - 0.5, s.y * H - 0.5)
          for (let c = 0; c < 3; c++) {
            const e = Math.abs(want[c] - got.data[i + c])
            sum += e
            if (e > mx) mx = e
            n++
          }
        }
      out[name] = { mean: sum / Math.max(1, n), max: mx, alphaBad, inside: insideN / (o.width * o.height), outside: outsideN / (o.width * o.height), size: [got.width, got.height], want: [o.width, o.height] }
    }

    // ── 2. 격자 점: 그림 위의 점이 식이 말하는 결과 자리에 그려진다 ──
    const gridX = [0.12, 0.31, 0.5, 0.69, 0.88]
    const gridY = [0.15, 0.38, 0.62, 0.85]
    const RADIUS = 6
    E.loadPixels(W, H, (x, y) => {
      for (const gx of gridX)
        for (const gy of gridY) {
          const dx = x + 0.5 - gx * W
          const dy = y + 0.5 - gy * H
          if (dx * dx + dy * dy <= RADIUS * RADIUS) return [255, 255, 255]
        }
      return [30, 30, 30]
    })
    const dots = (geo: Geometry, edge: number): { worst: number; mean: number; found: number } => {
      const got = E.thumb({ geometry: geo }, edge)
      let worst = 0
      let total = 0
      let found = 0
      for (const gx of gridX)
        for (const gy of gridY) {
          const p = orientedToOutput(geo, W, H, { x: gx, y: gy })
          const px = p.x * got.width
          const py = p.y * got.height
          const win = Math.ceil(RADIUS * 3 * (got.width / outputSize(geo, W, H).width)) + 3
          if (px < win || py < win || px > got.width - win || py > got.height - win) continue
          let sw = 0
          let sx = 0
          let sy = 0
          for (let y = Math.floor(py - win); y <= Math.ceil(py + win); y++)
            for (let x = Math.floor(px - win); x <= Math.ceil(px + win); x++) {
              const w = Math.max(0, got.data[(y * got.width + x) * 4] - 40)
              sw += w
              sx += w * (x + 0.5)
              sy += w * (y + 0.5)
            }
          if (sw <= 0) continue
          const err = Math.hypot(sx / sw - px, sy / sw - py)
          worst = Math.max(worst, err)
          total += err
          found++
        }
      return { worst, mean: total / Math.max(1, found), found }
    }
    const dotGeo: Geometry = { ...def, vertical: 16, horizontal: -10, straighten: 7, crop: rotatedBounds(W, H, { straighten: 7, vertical: 16, horizontal: -10 }) }
    out.dotsFull = dots(dotGeo, 8192)
    // 작은 미리보기(썸네일)도 같은 변환
    out.dotsThumb = dots(dotGeo, 420)
    out.dotsPlain = dots({ ...def, straighten: 7, crop: rotatedBounds(W, H, 7) }, 8192)

    // ── 3. 부분 보정: 범위는 그림에 붙어 있다(결과에서는 사영을 따라 옮겨 간다) ──
    E.loadPixels(W, H, () => [100, 100, 100])
    const maskAt = { x: 0.3, y: 0.66 }
    const m: LocalMask = {
      id: 'm',
      type: 'radial',
      on: true,
      invert: false,
      x0: maskAt.x,
      y0: maskAt.y,
      x1: maskAt.x,
      y1: maskAt.y,
      rx: 0.05,
      ry: 0.075,
      angle: 0,
      feather: 60,
      adj: { exposure: 1.5, contrast: 0, highlights: 0, shadows: 0, temp: 0, tint: 0, saturation: 0, clarity: 0 },
    }
    const maskGeo: Geometry = { ...def, vertical: 18, horizontal: 8, straighten: -5, crop: maxCrop(W, H, { straighten: -5, vertical: 18, horizontal: 8 }, null) }
    const withMask = E.thumb({ geometry: maskGeo, masks: [m] }, 8192)
    {
      let sw = 0
      let sx = 0
      let sy = 0
      for (let y = 0; y < withMask.height; y++)
        for (let x = 0; x < withMask.width; x++) {
          const w = Math.max(0, withMask.data[(y * withMask.width + x) * 4] - 104)
          sw += w
          sx += w * (x + 0.5)
          sy += w * (y + 0.5)
        }
      const p = orientedToOutput(maskGeo, W, H, maskAt)
      out.mask = { err: Math.hypot(sx / sw - p.x * withMask.width, sy / sw - p.y * withMask.height), weight: sw }
    }

    // ── 4. 밉 고르기: 흰 노이즈의 남는 세기는 밉 단계가 정한다 → 같은 축소율의 평평한 그림과 같아야 한다 ──
    const N = 1024
    E.loadPixels(N, N, (x, y) => {
      const v = hash(x, y) < 0.5 ? 20 : 235
      return [v, v, v]
    })
    const lodGeo: Geometry = { ...def, vertical: 30, crop: maxCrop(N, N, { straighten: 0, vertical: 30 }, null) }
    const lodOut = outputSize(lodGeo, N, N)
    const lodEdge = Math.round(Math.max(lodOut.width, lodOut.height) * 0.5)
    const lodGot = E.thumb({ geometry: lodGeo }, lodEdge)
    const k = lodGot.width / lodOut.width
    const flat = E.thumb({}, Math.round(N * k))
    const lod: Record<string, unknown> = { nominal: lumaStd(flat, flat.width >> 1, flat.height >> 1, 40), scale: k }
    for (const [name, v] of [['top', 0.1], ['center', 0.5], ['bottom', 0.9]] as const) {
      // 이 자리에서 결과 화소 하나가 그림 화소 몇 개인가(더 줄어드는 쪽)
      const e = 1e-4
      const at = (du: number, dv: number) => outputToOriented(lodGeo, N, N, { x: 0.5 + du, y: v + dv })
      const jx = { x: ((at(e, 0).x - at(-e, 0).x) * N) / (2 * e * lodGot.width), y: ((at(e, 0).y - at(-e, 0).y) * N) / (2 * e * lodGot.width) }
      const jy = { x: ((at(0, e).x - at(0, -e).x) * N) / (2 * e * lodGot.height), y: ((at(0, e).y - at(0, -e).y) * N) / (2 * e * lodGot.height) }
      const tr = jx.x * jx.x + jx.y * jx.y + jy.x * jy.x + jy.y * jy.y
      const det = jx.x * jy.y - jx.y * jy.x
      const foot = Math.sqrt(0.5 * (tr + Math.sqrt(Math.max(0, tr * tr - 4 * det * det))))
      const ref = E.thumb({}, Math.round(N / foot))
      lod[name] = { foot, got: lumaStd(lodGot, lodGot.width >> 1, Math.round(v * lodGot.height), 24), ref: lumaStd(ref, ref.width >> 1, ref.height >> 1, 40) }
    }
    out.lod = lod

    // ── 5. 아주 작은 원근 = 원근 없음(사영 길과 예전 길이 이어진다) ──
    await E.load(SCENE)
    const SW = (E.original as ImageData).width
    const SH = (E.original as ImageData).height
    const rich = {
      light: { exposure: 0.2, contrast: 25, highlights: -60, shadows: 50 },
      presence: { texture: 30, clarity: 30, vibrance: 30 },
      detail: { sharpen: 60, noise: 20, colorNoise: 20 },
      effects: { grain: 40, vignette: -40, glow: 40, halation: 30 },
      masks: [{ ...m, x0: 0.4, y0: 0.6, x1: 0.4, y1: 0.6, rx: 0.3, ry: 0.3, adj: { ...m.adj, exposure: 0.5, saturation: 20, clarity: 20 } }],
    }
    const zeroGeo: Geometry = { ...def, straighten: 7, crop: maxCrop(SW, SH, 7, null) }
    const zero = E.thumb({ ...rich, geometry: zeroGeo }, 8192)
    out.tiny = E.diff(E.thumb({ ...rich, geometry: { ...zeroGeo, vertical: 1e-5 } }, 8192), zero)
    out.tinyBounds = diffOpaque(E.thumb({ ...rich, geometry: { ...def, straighten: 7, horizontal: 1e-5, crop: rotatedBounds(SW, SH, 7) } }, 8192), E.thumb({ ...rich, geometry: { ...def, straighten: 7, crop: rotatedBounds(SW, SH, 7) } }, 8192))
    out.differs = E.diff(E.thumb({ ...rich, geometry: { ...zeroGeo, vertical: 3 } }, 8192), zero).mean

    // ── 6. 타일 내보내기 = 한 장 그리기(원근에서도 이음매 없음) ──
    E.boot({ tile: 256 })
    await E.load(SCENE)
    const tileGeo: Geometry = { ...def, vertical: 14, horizontal: -8, straighten: 5, crop: maxCrop(SW, SH, { straighten: 5, vertical: 14, horizontal: -8 }, null) }
    const single = E.thumb({ ...rich, geometry: tileGeo }, 8192)
    const tiled = await E.full({ ...rich, geometry: tileGeo })
    out.tiles = { ...E.diff(tiled, single), size: [tiled.width, tiled.height], count: Math.ceil(tiled.width / 256) * Math.ceil(tiled.height / 256) }
    // 자르기 화면(밖이 투명한 그림)도
    const viewGeo: Geometry = { ...def, vertical: -18, horizontal: 10, straighten: -4, crop: rotatedBounds(SW, SH, { straighten: -4, vertical: -18, horizontal: 10 }) }
    const viewSingle = E.thumb({ ...rich, geometry: viewGeo }, 8192)
    const viewTiled = await E.full({ ...rich, geometry: viewGeo })
    out.tilesBounds = diffOpaque(viewTiled, viewSingle)
    // 줄여 내보내기
    out.tilesSmall = E.diff(await E.full({ ...rich, geometry: tileGeo }, 700), E.thumb({ ...rich, geometry: tileGeo }, 700))
    E.boot()

    // ── 7. 히스토그램 · 스포이드는 같은 변환을 따른다 ──
    await E.load(SCENE)
    E.R.setParams(E.resolve({ geometry: tileGeo }))
    const hist = E.R.readHistogram()
    const center = outputToOriented(tileGeo, SW, SH, { x: 0.5, y: 0.5 })
    out.histogram = { total: hist.total, sample: E.R.sampleSource(center.x, center.y).map((v) => Number.isFinite(v)) }
    E.R.setParams(E.resolve())
    return out
  }

  return { perspective }
}
