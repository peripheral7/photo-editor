import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, EDGE_MAX, type ExportSettings } from '../../src/export/settings'
import { AREA_MAX, DETAIL_MIN_SCALE, engineSize, planRender, planSize } from '../../src/export/size'
import { DETAIL_MIN_SCALE as ENGINE_DETAIL_MIN } from '../../src/engine/tuning'
import { EXACT_PIXELS, STRIPS, planStrips, scaleBytes } from '../../src/export/estimate'

const S = (patch: Partial<ExportSettings>): ExportSettings => ({ ...DEFAULT_SETTINGS, ...patch })
const LAND = { width: 6000, height: 4000 }
const PORT = { width: 4000, height: 6000 }

describe('planSize', () => {
  it('원본은 그대로', () => {
    const p = planSize(LAND, S({ sizeMode: 'original' }))
    expect([p.width, p.height, p.scale, p.note]).toEqual([6000, 4000, 1, 'none'])
    expect(p.crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
  })

  it('비율 50 · 25 · 10', () => {
    expect(planSize(LAND, S({ sizeMode: 'percent', percent: 50 }))).toMatchObject({ width: 3000, height: 2000, scale: 0.5 })
    expect(planSize(LAND, S({ sizeMode: 'percent', percent: 25 }))).toMatchObject({ width: 1500, height: 1000 })
    expect(planSize({ width: 4001, height: 2999 }, S({ sizeMode: 'percent', percent: 10 }))).toMatchObject({ width: 400, height: 300 })
  })

  it('비율 100 초과는 확대를 켜야', () => {
    expect(planSize(LAND, S({ sizeMode: 'percent', percent: 200 }))).toMatchObject({ width: 6000, height: 4000, note: 'noUpscale' })
    expect(planSize({ width: 600, height: 400 }, S({ sizeMode: 'percent', percent: 200, upscale: true }))).toMatchObject({ width: 1200, height: 800, scale: 2, note: 'none' })
  })

  it('절댓값: 긴 변 · 짧은 변은 방향을 따라간다', () => {
    expect(planSize(LAND, S({ sizeMode: 'absolute', absKind: 'long', absPixels: 1920 }))).toMatchObject({ width: 1920, height: 1280 })
    expect(planSize(PORT, S({ sizeMode: 'absolute', absKind: 'long', absPixels: 1920 }))).toMatchObject({ width: 1280, height: 1920 })
    expect(planSize(LAND, S({ sizeMode: 'absolute', absKind: 'short', absPixels: 1080 }))).toMatchObject({ width: 1620, height: 1080 })
    expect(planSize(PORT, S({ sizeMode: 'absolute', absKind: 'short', absPixels: 1080 }))).toMatchObject({ width: 1080, height: 1620 })
  })

  it('절댓값: 가로 · 세로는 그 변이 딱 맞는다', () => {
    expect(planSize(PORT, S({ sizeMode: 'absolute', absKind: 'width', absPixels: 1000 }))).toMatchObject({ width: 1000, height: 1500 })
    expect(planSize(LAND, S({ sizeMode: 'absolute', absKind: 'height', absPixels: 1000 }))).toMatchObject({ width: 1500, height: 1000 })
    const odd = planSize({ width: 5473, height: 3649 }, S({ sizeMode: 'absolute', absKind: 'width', absPixels: 2048 }))
    expect(odd.width).toBe(2048)
    expect(Math.abs(odd.height - (3649 * 2048) / 5473)).toBeLessThanOrEqual(0.5)
  })

  it('절댓값: 원본보다 크면 원본 크기(확대 끔) · 켜면 커진다', () => {
    const small = { width: 1200, height: 800 }
    expect(planSize(small, S({ sizeMode: 'absolute', absKind: 'long', absPixels: 1920 }))).toMatchObject({ width: 1200, height: 800, note: 'noUpscale' })
    expect(planSize(small, S({ sizeMode: 'absolute', absKind: 'long', absPixels: 1920, upscale: true }))).toMatchObject({ width: 1920, height: 1280, note: 'none' })
  })

  it('메가픽셀 상한: 넘을 때만 줄이고 넘지 않는다', () => {
    const p = planSize(LAND, S({ sizeMode: 'absolute', absKind: 'mp', megapixels: 12 }))
    expect(p.width * p.height).toBeLessThanOrEqual(12e6)
    expect(p.width * p.height).toBeGreaterThan(11.9e6)
    expect(p.width / p.height).toBeCloseTo(1.5, 2)
    expect(planSize(LAND, S({ sizeMode: 'absolute', absKind: 'mp', megapixels: 50 }))).toMatchObject({ width: 6000, height: 4000, note: 'none' })
    // 확대를 켜도 상한은 늘리지 않는다
    expect(planSize(LAND, S({ sizeMode: 'absolute', absKind: 'mp', megapixels: 50, upscale: true }))).toMatchObject({ width: 6000, height: 4000 })
  })

  it('고정 화소 채우기: 딱 그 크기, 가운데가 잘린다', () => {
    const p = planSize(LAND, S({ sizeMode: 'fixed', fixedW: 1080, fixedH: 1350, fit: 'cover' }))
    expect([p.width, p.height, p.drawW, p.drawH, p.dx, p.dy]).toEqual([1080, 1350, 1080, 1350, 0, 0])
    expect(p.cropped).toBe(true)
    expect(p.crop.h).toBe(1)
    expect(p.crop.w).toBeCloseTo((1080 / 1350) * (4000 / 6000), 6)
    expect(p.crop.x).toBeCloseTo((1 - p.crop.w) / 2, 9)
    expect(p.scale).toBeCloseTo(1350 / 4000, 9)
    // 같은 비율이면 잘리지 않는다
    expect(planSize(LAND, S({ sizeMode: 'fixed', fixedW: 1500, fixedH: 1000, fit: 'cover' }))).toMatchObject({ width: 1500, height: 1000, cropped: false })
  })

  it('고정 화소 채우기: 원본이 작으면 비율만 지키고 작게(확대 끔)', () => {
    const p = planSize({ width: 1000, height: 800 }, S({ sizeMode: 'fixed', fixedW: 3840, fixedH: 2160, fit: 'cover' }))
    expect(p.note).toBe('noUpscale')
    expect([p.width, p.height]).toEqual([1000, 563])
    expect(p.scale).toBe(1)
    expect(p.crop.w).toBe(1)
    expect(p.crop.h).toBeCloseTo(563 / 800, 6)
    const up = planSize({ width: 1000, height: 800 }, S({ sizeMode: 'fixed', fixedW: 3840, fixedH: 2160, fit: 'cover', upscale: true }))
    expect([up.width, up.height, up.note]).toEqual([3840, 2160, 'none'])
    expect(up.scale).toBeCloseTo(3.84, 9)
  })

  it('고정 화소 안에 맞추기: 딱 그 크기, 여백이 생긴다', () => {
    const p = planSize(LAND, S({ sizeMode: 'fixed', fixedW: 1080, fixedH: 1350, fit: 'contain' }))
    expect([p.width, p.height, p.drawW, p.drawH, p.dx, p.dy]).toEqual([1080, 1350, 1080, 720, 0, 315])
    expect(p.padded).toBe(true)
    expect(p.crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
    const q = planSize(PORT, S({ sizeMode: 'fixed', fixedW: 1920, fixedH: 1080, fit: 'contain' }))
    expect([q.width, q.height, q.drawW, q.drawH, q.dx, q.dy]).toEqual([1920, 1080, 720, 1080, 600, 0])
  })

  it('고정 화소 안에 맞추기: 원본이 작으면 틀도 같이 작아진다(확대 끔)', () => {
    const p = planSize({ width: 600, height: 400 }, S({ sizeMode: 'fixed', fixedW: 1080, fixedH: 1080, fit: 'contain' }))
    expect([p.width, p.height, p.drawW, p.drawH, p.dx, p.dy, p.note]).toEqual([600, 600, 600, 400, 0, 100, 'noUpscale'])
  })

  it('고정 화소 긴 변만: 상자 안에 들어가고 늘이지 않는다', () => {
    expect(planSize(LAND, S({ sizeMode: 'fixed', fixedW: 1080, fixedH: 1350, fit: 'inside' }))).toMatchObject({ width: 1080, height: 720, padded: false, cropped: false })
    expect(planSize(PORT, S({ sizeMode: 'fixed', fixedW: 1920, fixedH: 1080, fit: 'inside' }))).toMatchObject({ width: 720, height: 1080 })
    expect(planSize({ width: 600, height: 400 }, S({ sizeMode: 'fixed', fixedW: 1080, fixedH: 1080, fit: 'inside' }))).toMatchObject({ width: 600, height: 400, note: 'noUpscale' })
  })

  it('확대해도 끝 크기를 넘지 않는다', () => {
    const p = planSize(LAND, S({ sizeMode: 'percent', percent: 400, upscale: true }))
    expect(p.note).toBe('capped')
    expect(Math.max(p.width, p.height)).toBeLessThanOrEqual(EDGE_MAX)
    expect(p.width * p.height).toBeLessThanOrEqual(AREA_MAX)
    expect(p.width / p.height).toBeCloseTo(1.5, 2)
    // 큰 원본 자체는 줄이지 않는다
    expect(planSize({ width: 20000, height: 9000 }, S({ sizeMode: 'original' }))).toMatchObject({ width: 20000, height: 9000, note: 'none' })
  })

  it('아주 작은 그림도 1화소 아래로 가지 않는다', () => {
    const p = planSize({ width: 3, height: 2000 }, S({ sizeMode: 'percent', percent: 10 }))
    expect(p.width).toBe(1)
    expect(p.height).toBe(200)
  })
})

describe('planRender', () => {
  it('엔진과 같은 기준 배율', () => expect(DETAIL_MIN_SCALE).toBe(ENGINE_DETAIL_MIN))

  it('원본 크기는 그대로 그려 옮긴다', () => {
    const plan = planSize(LAND, S({ sizeMode: 'original' }))
    expect(planRender(LAND, plan)).toEqual({ maxEdge: 6000, width: 6000, height: 4000, sx: 0, sy: 0, sw: 6000, sh: 4000, resample: false })
  })

  it('30% 이상 축소는 엔진이 바로 그 크기로', () => {
    const plan = planSize(LAND, S({ sizeMode: 'percent', percent: 50 }))
    expect(planRender(LAND, plan)).toMatchObject({ maxEdge: 3000, width: 3000, height: 2000, resample: false, sw: 3000, sh: 2000 })
  })

  it('30% 미만은 세부가 살아 있는 크기로 그린 뒤 줄인다', () => {
    for (const percent of [10, 15, 20, 29]) {
      const plan = planSize(LAND, S({ sizeMode: 'percent', percent }))
      const r = planRender(LAND, plan)
      expect(r.resample).toBe(true)
      expect(r.maxEdge / 6000).toBeGreaterThanOrEqual(DETAIL_MIN_SCALE - 1e-9)
      expect(r.maxEdge / 6000).toBeLessThan(DETAIL_MIN_SCALE * 2 + 1e-9)
      // 2배씩 줄이면 닿는 크기
      const steps = Math.log2(r.width / plan.width)
      expect(Math.abs(steps - Math.round(steps))).toBeLessThan(0.01)
    }
  })

  it('채우기: 쓰는 부분이 그림 자리보다 작지 않고 가운데', () => {
    const plan = planSize(LAND, S({ sizeMode: 'fixed', fixedW: 1080, fixedH: 1350, fit: 'cover' }))
    const r = planRender(LAND, plan)
    expect(r.resample).toBe(false)
    expect([r.sw, r.sh]).toEqual([1080, 1350])
    expect(r.height).toBeGreaterThanOrEqual(1350)
    expect(r.height).toBeLessThanOrEqual(1351)
    expect(Math.abs(r.sx - (r.width - 1080) / 2)).toBeLessThanOrEqual(0.5)
    expect(r.sx + r.sw).toBeLessThanOrEqual(r.width)
    expect(r.sy + r.sh).toBeLessThanOrEqual(r.height)
  })

  it('안에 맞추기: 그림 자리 크기로 그린다', () => {
    const src = { width: 2000, height: 3000 }
    const plan = planSize(src, S({ sizeMode: 'fixed', fixedW: 1920, fixedH: 1080, fit: 'contain' }))
    const r = planRender(src, plan)
    expect([r.width, r.height, r.sw, r.sh, r.resample]).toEqual([720, 1080, 720, 1080, false])
    // 30% 미만이면 2배로 그린 뒤 줄인다
    const big = planRender(PORT, planSize(PORT, S({ sizeMode: 'fixed', fixedW: 1920, fixedH: 1080, fit: 'contain' })))
    expect([big.width, big.height, big.resample]).toEqual([1440, 2160, true])
  })

  it('확대는 원본 크기로 그린 뒤 늘린다', () => {
    const src = { width: 600, height: 400 }
    const r = planRender(src, planSize(src, S({ sizeMode: 'percent', percent: 200, upscale: true })))
    expect(r).toMatchObject({ maxEdge: 600, width: 600, height: 400, resample: true, sw: 600, sh: 400 })
  })

  it('여러 크기에서 쓰는 부분이 캔버스 안에 든다', () => {
    const sources = [LAND, PORT, { width: 5473, height: 3649 }, { width: 8192, height: 5461 }, { width: 1801, height: 1199 }, { width: 333, height: 2001 }]
    const settings: Partial<ExportSettings>[] = [
      { sizeMode: 'percent', percent: 33 },
      { sizeMode: 'percent', percent: 77 },
      { sizeMode: 'absolute', absKind: 'short', absPixels: 1080 },
      { sizeMode: 'absolute', absKind: 'width', absPixels: 1001 },
      { sizeMode: 'absolute', absKind: 'mp', megapixels: 2 },
      { sizeMode: 'fixed', fixedW: 1080, fixedH: 1080, fit: 'cover' },
      { sizeMode: 'fixed', fixedW: 1920, fixedH: 1080, fit: 'cover' },
      { sizeMode: 'fixed', fixedW: 1080, fixedH: 1350, fit: 'contain' },
      { sizeMode: 'fixed', fixedW: 3840, fixedH: 2160, fit: 'inside' },
      { sizeMode: 'fixed', fixedW: 301, fixedH: 299, fit: 'cover' },
    ]
    for (const src of sources)
      for (const st of settings) {
        const plan = planSize(src, S(st))
        const r = planRender(src, plan)
        const e = engineSize(src, r.maxEdge)
        expect([r.width, r.height]).toEqual([e.width, e.height])
        expect(plan.drawW).toBeLessThanOrEqual(plan.width)
        expect(plan.drawH).toBeLessThanOrEqual(plan.height)
        expect(plan.dx + plan.drawW).toBeLessThanOrEqual(plan.width)
        expect(plan.dy + plan.drawH).toBeLessThanOrEqual(plan.height)
        expect(r.sx).toBeGreaterThanOrEqual(0)
        expect(r.sy).toBeGreaterThanOrEqual(0)
        expect(r.sx + r.sw).toBeLessThanOrEqual(r.width + 1e-6)
        expect(r.sy + r.sh).toBeLessThanOrEqual(r.height + 1e-6)
        if (!r.resample) expect([r.sw, r.sh]).toEqual([plan.drawW, plan.drawH])
      }
  })
})

describe('예상 용량 띠', () => {
  it('긴 변을 그대로 두고 짧은 변을 따라 고르게', () => {
    const plan = planSize(LAND, S({ sizeMode: 'original' }))
    const sp = planStrips(LAND, plan)
    expect(sp.horizontal).toBe(true)
    expect(sp.starts).toHaveLength(STRIPS)
    const px = sp.thickness * LAND.height
    expect(px % 16).toBeCloseTo(0, 6)
    expect(px * LAND.width * STRIPS).toBeLessThanOrEqual(EXACT_PIXELS * 1.1)
    expect(px * LAND.width * STRIPS).toBeGreaterThan(EXACT_PIXELS * 0.8)
    for (let i = 0; i < STRIPS; i++) {
      expect(sp.starts[i]).toBeGreaterThanOrEqual(0)
      expect(sp.starts[i] + sp.thickness).toBeLessThanOrEqual(1)
      if (i > 0) expect(sp.starts[i]).toBeGreaterThanOrEqual(sp.starts[i - 1] + sp.thickness)
    }
    // 가운데에 대해 대칭
    expect(sp.starts[0] + sp.starts[STRIPS - 1] + sp.thickness).toBeCloseTo(1, 9)
  })

  it('세로 사진은 세로 띠', () => {
    const sp = planStrips(PORT, planSize(PORT, S({ sizeMode: 'original' })))
    expect(sp.horizontal).toBe(false)
    expect(sp.thickness * PORT.width * PORT.height * STRIPS).toBeLessThanOrEqual(EXACT_PIXELS * 1.1)
  })

  it('채우기에서는 쓰는 부분 안에만 놓는다', () => {
    const plan = planSize(LAND, S({ sizeMode: 'fixed', fixedW: 6000, fixedH: 2000, fit: 'cover' }))
    expect(plan.crop.h).toBeCloseTo(0.5, 6)
    const sp = planStrips(LAND, plan)
    for (const y of sp.starts) {
      expect(y).toBeGreaterThanOrEqual(plan.crop.y - 1e-9)
      expect(y + sp.thickness).toBeLessThanOrEqual(plan.crop.y + plan.crop.h + 1e-9)
    }
  })

  it('작은 그림에서도 겹치지 않는다', () => {
    const src = { width: 3000, height: 100 }
    const sp = planStrips(src, planSize(src, S({ sizeMode: 'original' })))
    expect(sp.thickness * src.height * STRIPS).toBeLessThanOrEqual(src.height)
  })

  it('화소 수에 비례해 늘리고 파일 머리는 한 번만', () => {
    expect(scaleBytes(1000, 100, 1000)).toBe(10000)
    expect(scaleBytes(4 * 600 + 4000, 400, 4000, 4, 600)).toBe(40600)
    expect(scaleBytes(100, 0, 1000)).toBe(0)
    expect(scaleBytes(100, 50, 1000, 4, 600)).toBe(600)
  })
})
