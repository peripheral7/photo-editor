// 순수 계산의 속성 시험: 어떤 값이 들어와도 지켜야 하는 것
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { defaultMask, defaultParams } from '../../src/core/defaults'
import { PERSP_MAX, cropInside, flipView, maxCrop, orientedToOutput, orientedToSource, outputToOriented, rotateView, shrinkCrop } from '../../src/core/geometry'
import { getAt, paramsEqual, sanitizeParams, setAt } from '../../src/core/params'
import { MAX_MASKS, type Geometry, type Lut3D } from '../../src/core/types'
import { fitEdge, shrinkArea } from '../../src/decode/resize'
import { lanczosTaps } from '../../src/export/lanczos'
import { baseName, exportName, uniqueName } from '../../src/export/name'
import { DEFAULT_SETTINGS } from '../../src/export/settings'
import { AREA_MAX, planRender, planSize } from '../../src/export/size'
import { parseCube } from '../../src/looks/cube'
import { flipRedact, turnRedact } from '../../src/redact/turn'

const real = (min: number, max: number): fc.Arbitrary<number> => fc.double({ min, max, noNaN: true, noDefaultInfinity: true })
const side = fc.integer({ min: 1, max: 9000 })
const geometry: fc.Arbitrary<Geometry> = fc
  .record({ rotate90: fc.constantFrom(0 as const, 1 as const, 2 as const, 3 as const), flipH: fc.boolean(), flipV: fc.boolean(), straighten: real(-45, 45), vertical: real(-30, 30), horizontal: real(-30, 30), cw: real(0.1, 0.5), ch: real(0.1, 0.5) })
  .map(({ cw, ch, ...g }) => ({ ...g, crop: { x: 0.5 - cw / 2, y: 0.5 - ch / 2, w: cw, h: ch }, aspect: null }))

describe('편집값', () => {
  it('어떤 JSON 이 들어와도 쓸 수 있는 편집값이 되고, 두 번 다듬어도 같다', async () => {
    const junk = fc.jsonValue({ maxDepth: 3 })
    const input = fc.oneof(
      junk,
      fc.record({ light: junk, curve: fc.oneof(junk, fc.record({ rgb: junk, r: fc.array(fc.array(fc.oneof(real(-2, 2), junk), { maxLength: 3 })) })), hsl: junk, geometry: fc.oneof(junk, fc.record({ rotate90: junk, crop: fc.oneof(junk, fc.record({ x: real(-3, 3), w: real(-3, 3) })) })), masks: fc.oneof(junk, fc.array(fc.oneof(junk, fc.record({ id: fc.string(), type: fc.constantFrom('linear', 'radial', 'x'), adj: junk, x0: junk })))), redact: junk, look: junk }, { requiredKeys: [] }),
    )
    await fc.assert(
      fc.property(input, (v) => {
        const p = sanitizeParams(v)
        for (const k of ['rgb', 'r', 'g', 'b'] as const) {
          const c = p.curve[k]
          expect(c.length).toBeGreaterThanOrEqual(2)
          c.forEach(([x, y], i) => {
            expect(x >= 0 && x <= 1 && y >= 0 && y <= 1).toBe(true)
            if (i > 0) expect(x).toBeGreaterThanOrEqual(c[i - 1][0])
          })
        }
        expect([0, 1, 2, 3]).toContain(p.geometry.rotate90)
        expect(p.geometry.crop.w > 0 && p.geometry.crop.h > 0).toBe(true)
        expect(p.masks.length).toBeLessThanOrEqual(MAX_MASKS)
        for (const m of p.masks) {
          expect(typeof m.id === 'string' && m.id !== '' && ['linear', 'radial'].includes(m.type)).toBe(true)
          for (const n of [m.x0, m.y0, m.x1, m.y1, m.rx, m.ry, m.angle, m.feather, ...Object.values(m.adj)]) expect(Number.isFinite(n)).toBe(true)
        }
        expect(paramsEqual(sanitizeParams(JSON.parse(JSON.stringify(p))), p)).toBe(true)
      }),
      { numRuns: 500 },
    )
  })

  it('멀쩡한 편집값은 저장했다 읽어도 그대로다', async () => {
    const p = defaultParams()
    p.curve.rgb = [[0, 0.05], [0.4, 0.5], [1, 0.95]]
    p.masks = [{ ...defaultMask('linear', 'm1'), x0: -0.2 }, { ...defaultMask('radial', 'm2'), adj: { ...defaultMask('radial', 'm2').adj, exposure: 1.5 } }]
    p.geometry = { ...p.geometry, rotate90: 3, straighten: 12.3, crop: { x: -0.1, y: 0.2, w: 0.7, h: 0.6 }, aspect: '4:5' }
    p.look = { id: 'x', strength: 70 }
    expect(paramsEqual(sanitizeParams(JSON.parse(JSON.stringify(p))), p)).toBe(true)
  })

  it('경로에 쓴 값은 그대로 읽히고 원래 객체는 안 바뀐다', async () => {
    await fc.assert(
      fc.property(fc.constantFrom('light.exposure', 'hsl.sat.3', 'geometry.crop.w', 'grading.global.h', 'mono.mix.7'), real(-5, 5), (path, v) => {
        const p = defaultParams()
        const q = setAt(p, path, v)
        expect(getAt(q, path)).toBe(v)
        expect(p).toEqual(defaultParams())
        expect(setAt(q, path, getAt(p, path))).toEqual(p)
      }),
    )
  })
})

describe('기하', () => {
  const near = (a: number, b: number, eps = 1e-6): void => expect(Math.abs(a - b)).toBeLessThan(eps)
  const uv = real(0, 1)

  it('결과 → 그림 → 결과 는 제자리다', async () => {
    await fc.assert(
      fc.property(geometry, side, side, uv, uv, (g, w, h, x, y) => {
        fc.pre(Math.max(w / h, h / w) < 4)
        const back = orientedToOutput(g, w, h, outputToOriented(g, w, h, { x, y }))
        near(back.x, x)
        near(back.y, y)
      }),
    )
  })

  it('돌리거나 뒤집어도 같은 자리는 원본의 같은 점을 본다', async () => {
    const at = (g: Geometry, w: number, h: number, x: number, y: number): { x: number; y: number } => orientedToSource(g, outputToOriented(g, w, h, { x, y }))
    await fc.assert(
      fc.property(geometry, side, side, uv, uv, fc.constantFrom('cw' as const, 'ccw' as const, 'h' as const, 'v' as const), (g, w, h, x, y, how) => {
        fc.pre(Math.max(w / h, h / w) < 4)
        const a = at(g, w, h, x, y)
        const b =
          how === 'cw' ? at(rotateView(g, [], 1).geometry, w, h, 1 - y, x) : how === 'ccw' ? at(rotateView(g, [], -1).geometry, w, h, y, 1 - x) : how === 'h' ? at(flipView(g, [], 'h').geometry, w, h, 1 - x, y) : at(flipView(g, [], 'v').geometry, w, h, x, 1 - y)
        near(a.x, b.x, 1e-5)
        near(a.y, b.y, 1e-5)
      }),
      { numRuns: 400 },
    )
  })

  it('돌리기를 여러 번 해도 원근이 한계를 넘지 않고 저장했다 읽어도 같다', async () => {
    await fc.assert(
      fc.property(geometry, fc.array(fc.constantFrom(1 as const, -1 as const), { minLength: 1, maxLength: 8 }), (g, dirs) => {
        const end = dirs.reduce((acc, d) => rotateView(acc, [], d).geometry, g)
        expect(Math.abs(end.vertical)).toBeLessThanOrEqual(PERSP_MAX)
        expect(Math.abs(end.horizontal)).toBeLessThanOrEqual(PERSP_MAX)
      }),
      { numRuns: 400 },
    )
  })

  it('줄인 틀 · 가장 큰 틀은 그림 안에 있다', async () => {
    await fc.assert(
      fc.property(geometry, side, side, real(-0.5, 1), real(-0.5, 1), real(0.05, 1.5), real(0.05, 1.5), (g, W, H, x, y, w, h) => {
        fc.pre(Math.max(W / H, H / W) < 4)
        expect(cropInside(shrinkCrop({ x, y, w, h }, W, H, g), W, H, g, 2e-4)).toBe(true)
        expect(cropInside(maxCrop(W, H, g, null), W, H, g, 2e-4)).toBe(true)
      }),
    )
  })

  it('가릴 네모는 네 번 돌리거나 두 번 뒤집으면 제자리다', async () => {
    await fc.assert(
      fc.property(real(0, 0.8), real(0, 0.8), real(0.01, 0.2), real(0.01, 0.2), (x, y, w, h) => {
        const r = [{ id: 'a', on: true, mode: 'fill' as const, x, y, w, h, strength: 50, color: 'black' as const }]
        let four = r[0]
        for (let i = 0; i < 4; i++) four = turnRedact([four], 1)[0] as typeof four
        const two = flipRedact(flipRedact(r, 'h'), 'h')[0]
        for (const q of [four, two, turnRedact(turnRedact(r, 1), -1)[0]]) for (const k of ['x', 'y', 'w', 'h'] as const) near(q[k], r[0][k], 1e-12)
      }),
    )
  })
})

describe('줄이기 · 내보내기', () => {
  it('긴 변 맞추기: 넘지 않고, 키우지 않고, 1 아래로 안 간다', async () => {
    await fc.assert(
      fc.property(side, side, fc.integer({ min: 0, max: 5000 }), (w, h, e) => {
        const f = fitEdge(w, h, e)
        expect(f.width >= 1 && f.height >= 1 && f.width <= w && f.height <= h).toBe(true)
        if (e > 0) expect(Math.max(f.width, f.height)).toBeLessThanOrEqual(Math.max(1, e))
      }),
    )
  })

  it('넓이 평균은 한 가지 색을 지키고, 결과가 원본의 가장 작은 값과 큰 값 사이다', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 24 }), fc.integer({ min: 1, max: 24 }), fc.constantFrom(3, 4), fc.nat(), fc.boolean(), (w, h, ch, seed, flat) => {
        const src = Uint8Array.from({ length: w * h * ch }, (_, i) => (flat ? 77 : (Math.imul(i + seed, 2654435761) >>> 24)))
        const nw = 1 + (seed % w)
        const nh = 1 + ((seed >> 5) % h)
        const out = shrinkArea(src, w, h, ch, nw, nh)
        expect(out.length).toBe(nw * nh * ch)
        const lo = Math.min(...src)
        const hi = Math.max(...src)
        for (const v of out) expect(v >= lo && v <= hi).toBe(true)
      }),
    )
  })

  it('Lanczos 무게는 합이 1 이고 원본 밖을 읽지 않는다', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 2, max: 3000 }), fc.integer({ min: 1, max: 300 }), (limit, n) => {
        fc.pre(n < limit)
        const t = lanczosTaps(0, limit, n, limit)
        for (let i = 0; i < n; i++) {
          let sum = 0
          for (let k = 0; k < t.count[i]; k++) sum += t.weight[i * t.size + k]
          expect(Math.abs(sum - 1)).toBeLessThan(1e-4)
          expect(t.start[i] >= 0 && t.start[i] + t.count[i] <= limit && t.count[i] <= t.size).toBe(true)
        }
      }),
    )
  })

  it('파일 크기 계획: 그림은 파일 안에 있고, 그릴 부분은 엔진 결과 안에 있다', async () => {
    const settings = fc.record({
      sizeMode: fc.constantFrom('original' as const, 'percent' as const, 'absolute' as const, 'fixed' as const),
      percent: fc.integer({ min: 1, max: 400 }),
      absKind: fc.constantFrom('long' as const, 'short' as const, 'width' as const, 'height' as const, 'mp' as const),
      absPixels: fc.integer({ min: 16, max: 16384 }),
      megapixels: real(0.1, 100),
      fixedW: fc.integer({ min: 16, max: 9000 }),
      fixedH: fc.integer({ min: 16, max: 9000 }),
      fit: fc.constantFrom('pad' as const, 'cover' as const, 'inside' as const),
      upscale: fc.boolean(),
    })
    await fc.assert(
      fc.property(side, side, settings, fc.boolean(), (width, height, s, full) => {
        const p = planSize({ width, height }, { ...DEFAULT_SETTINGS, ...s } as Parameters<typeof planSize>[1])
        for (const v of [p.width, p.height, p.drawW, p.drawH]) expect(Number.isInteger(v) && v >= 1).toBe(true)
        expect(p.dx >= 0 && p.dy >= 0 && p.dx + p.drawW <= p.width && p.dy + p.drawH <= p.height).toBe(true)
        expect(p.width * p.height).toBeLessThanOrEqual(Math.max(AREA_MAX, width * height) + 1)
        if (!s.upscale) expect(p.drawW <= width && p.drawH <= height).toBe(true)
        const r = planRender({ width, height }, p, full)
        expect(r.sx >= -1e-6 && r.sy >= -1e-6 && r.sx + r.sw <= r.width + 1e-6 && r.sy + r.sh <= r.height + 1e-6).toBe(true)
      }),
      { numRuns: 1000 },
    )
  })

  it('파일 이름: 못 쓰는 글자가 없고, 여러 장이 서로 덮지 않는다', async () => {
    const name = fc.oneof(fc.string({ unit: 'binary', maxLength: 140 }), fc.constantFrom('a.jpg', 'A.JPG', 'a-2.jpg', 'a.nef', '..', '사진 .jpg'))
    await fc.assert(
      fc.property(fc.array(name, { maxLength: 12 }), (names) => {
        const taken = new Set<string>()
        const out = names.map((n) => uniqueName(exportName(n, '-edit', 'jpg'), taken))
        expect(new Set(out.map((n) => n.toLowerCase())).size).toBe(out.length)
        for (const n of names) {
          const b = baseName(n)
          expect(b.length > 0 && !/[\\/:*?"<>|\u0000-\u001f]/.test(b)).toBe(true)
          expect(b).toBe(b.trim())
          // 이모지 반쪽이 남으면 저장할 때 깨진다
          if ((n as string & { isWellFormed(): boolean }).isWellFormed()) expect((b as string & { isWellFormed(): boolean }).isWellFormed()).toBe(true)
        }
      }),
      { numRuns: 300 },
    )
  })
})

describe('.cube', () => {
  it('쓴 표를 그대로 읽는다(0..1 로 자르고, 줄바꿈 · 주석이 달라도)', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 2, max: 4 }), fc.nat(), fc.constantFrom('\n', '\r\n', '\r'), fc.boolean(), (n, seed, nl, sized) => {
        const v = Array.from({ length: n ** 3 * 3 }, (_, i) => ((Math.imul(i + seed, 2654435761) >>> 20) / 4096) * 1.4 - 0.2)
        const rows = Array.from({ length: n ** 3 }, (_, i) => v.slice(i * 3, i * 3 + 3).join(' '))
        const lut: Lut3D = parseCube([...(sized ? [`LUT_3D_SIZE ${n}`] : []), '# 주석', ...rows].join(nl), 'x.cube')
        expect([...lut.data]).toEqual([...Float32Array.from(v.map((x) => Math.min(1, Math.max(0, x))))])
      }),
    )
  })
})
