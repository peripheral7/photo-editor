// 가리기 계산 · 좌표 · 저장본 호환(순수 계산)
import { describe, expect, it } from 'vitest'
import { defaultParams } from '../../src/core/defaults'
import { rotateView, flipView } from '../../src/core/geometry'
import { sanitizeParams } from '../../src/core/params'
import type { DecodedImage, RedactItem } from '../../src/core/types'
import { MODEL_SIZE, blurBox, blurSigma, fillPlain, mosaicCell, madStd, membrane, modelFinish, modelPrepare, mosaicBox, regionFor, rng, solidBox, type Box, type Region } from '../../src/redact/ops'
import { blendPatch, readComposite, readRegion, readSource, sourceBox } from '../../src/redact/pixels'
import { flipRedact, turnRedact } from '../../src/redact/turn'

const item = (over: Partial<RedactItem> = {}): RedactItem => ({ id: 'a', on: true, mode: 'fill', x: 0.2, y: 0.3, w: 0.25, h: 0.1, strength: 50, color: 'black', ...over })

/** 회색 바탕(노이즈 sigma) 위에 밝은 글자 판 */
function scene(w: number, h: number, box: Box, sigma: number, seed = 3): Region {
  const rand = rng(seed)
  const g = (): number => Math.sqrt(-2 * Math.log(Math.max(1e-7, rand()))) * Math.cos(2 * Math.PI * rand())
  const data = new Float32Array(w * h * 3)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const inside = x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1
      // 글자 대신 줄무늬
      const v = inside ? (Math.floor((x - box.x0) / 6) % 2 ? 230 : 150) : 60 + (x / w) * 20
      for (let c = 0; c < 3; c++) data[(y * w + x) * 3 + c] = v + g() * sigma
    }
  return { w, h, data }
}

const stat = (reg: Region, rgb: Float32Array, b: Box): { mean: number; hp: number } => {
  const vals: number[] = []
  const diff: number[] = []
  for (let y = b.y0; y < b.y1; y++)
    for (let x = b.x0; x < b.x1 - 1; x++) {
      const i = (y * reg.w + x) * 3 + 1
      vals.push(rgb[i])
      diff.push((rgb[i] - rgb[i + 3]) / Math.SQRT2)
    }
  return { mean: vals.reduce((a, v) => a + v, 0) / vals.length, hp: madStd(diff) }
}

describe('저장본 호환', () => {
  it('옛 저장본(redact 없음)은 빈 목록으로 읽는다', () => {
    const old = defaultParams() as unknown as Record<string, unknown>
    delete old.redact
    expect(sanitizeParams(JSON.parse(JSON.stringify(old))).redact).toEqual([])
  })
  it('모양이 틀린 것은 버리고 네모는 그림 안으로', () => {
    const p = sanitizeParams({ ...defaultParams(), redact: [item(), { id: '', x: 0 }, null, 7, { ...item({ id: 'b' }), mode: 'nope', x: 0.9, w: 0.5, strength: 400, color: 'red' }, { ...item({ id: 'c' }), w: 0 }] })
    expect(p.redact.map((r) => r.id)).toEqual(['a', 'b'])
    expect(p.redact[1]).toMatchObject({ mode: 'fill', x: 0.9, strength: 100, color: 'black' })
    expect(p.redact[1].x + p.redact[1].w).toBeLessThanOrEqual(1 + 1e-12)
    expect(sanitizeParams(JSON.parse(JSON.stringify(p))).redact).toEqual(p.redact)
  })
})

describe('돌리기 · 뒤집기', () => {
  const W = 600
  const H = 400
  it('보이는 그림을 돌려도 같은 원본 화소를 가리킨다', () => {
    let geo = defaultParams().geometry
    let list = [item()]
    const want = sourceBox(list[0], geo, W, H)
    for (const step of ['r', 'r', 'h', 'l', 'v', 'r', 'h', 'l', 'l', 'v'] as const) {
      if (step === 'r' || step === 'l') {
        const dir = step === 'r' ? 1 : -1
        geo = rotateView(geo, [], dir).geometry
        list = turnRedact(list, dir)
      } else {
        geo = flipView(geo, [], step).geometry
        list = flipRedact(list, step)
      }
      const got = sourceBox(list[0], geo, W, H)
      for (const k of ['x0', 'y0', 'x1', 'y1'] as const) expect(Math.abs(got[k] - want[k])).toBeLessThanOrEqual(1)
    }
  })
})

describe('조각', () => {
  it('어느 방식이든 네모를 품고 그림 안이다', () => {
    const box = { x0: 5, y0: 900, x1: 300, y1: 1000 }
    for (const mode of ['fill', 'model', 'blur', 'mosaic', 'solid'] as const) {
      const r = regionFor(mode, box, 1500, 1000, 0.25, 50)
      expect(r.x0).toBeGreaterThanOrEqual(0)
      expect(r.y1).toBeLessThanOrEqual(1000)
      expect(r.x0 <= box.x0 && r.y0 <= box.y0 && r.x1 >= box.x1 && r.y1 >= box.y1).toBe(true)
    }
  })
})

describe('방식', () => {
  const box = { x0: 150, y0: 120, x1: 250, y1: 160 }
  const reg = scene(400, 280, box, 4)
  it('막 보간: 기울기를 잇는다', () => {
    const w = 40
    const h = 30
    const rgb = new Float32Array(w * h * 3)
    const hole = new Uint8Array(w * h)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const inHole = x > 12 && x < 28 && y > 8 && y < 22
        hole[y * w + x] = inHole ? 1 : 0
        for (let c = 0; c < 3; c++) rgb[(y * w + x) * 3 + c] = inHole ? 999 : 10 + x * 2
      }
    membrane(rgb, w, h, hole)
    expect(Math.abs(rgb[(15 * w + 20) * 3] - 50)).toBeLessThan(1.5)
  })
  it('메우기: 글자가 사라지고 바탕 밝기 · 노이즈 세기가 주변과 비슷하다', () => {
    const out = fillPlain(reg, box, 1, 11)
    const inside = stat(reg, out.rgb, box)
    const around = stat(reg, reg.data, { x0: 40, y0: 40, x1: 140, y1: 100 })
    expect(Math.abs(inside.mean - 70)).toBeLessThan(8)
    expect(inside.hp).toBeGreaterThan(around.hp * 0.6)
    expect(inside.hp).toBeLessThan(around.hp * 1.6)
    // 네모 안은 다 덮고, 먼 곳은 건드리지 않는다
    for (let y = box.y0; y < box.y1; y++) for (let x = box.x0; x < box.x1; x++) expect(out.alpha[y * reg.w + x]).toBe(1)
    expect(out.alpha[5 * reg.w + 5]).toBe(0)
    expect(out.alpha[(reg.h - 5) * reg.w + reg.w - 5]).toBe(0)
    // 같은 씨앗이면 같은 결과
    expect(fillPlain(reg, box, 1, 11).rgb).toEqual(out.rgb)
  })
  it('흐림 · 모자이크 · 단색은 네모만 바꾼다', () => {
    for (const out of [blurBox(reg, box, 1, 50), mosaicBox(reg, box, 1, 50), solidBox(reg, box, 'white')]) {
      let n = 0
      for (let i = 0; i < out.alpha.length; i++) n += out.alpha[i]
      expect(n).toBe((box.x1 - box.x0) * (box.y1 - box.y0))
    }
    const m = mosaicBox(reg, box, 1, 100)
    expect(m.rgb[(box.y0 * reg.w + box.x0) * 3]).toBe(m.rgb[((box.y0 + 1) * reg.w + box.x0 + 1) * 3])
    expect(solidBox(reg, box, 'white').rgb[0]).toBe(255)
    const near = solidBox(reg, box, 'around').rgb[1]
    expect(near).toBeGreaterThan(50)
    expect(near).toBeLessThan(90)
    // 흐림: 줄무늬 대비가 크게 준다
    const b = blurBox(reg, box, 1, 50)
    const mid = (box.y0 + 20) * reg.w
    expect(Math.abs(b.rgb[(mid + 200) * 3] - b.rgb[(mid + 206) * 3])).toBeLessThan(10)
  })
  it('모델 앞뒤: 512 입력 · 구멍 표시 · 어두우면 밝혀 넣고 되돌린다', () => {
    const inp = modelPrepare(reg, box, 1)
    const S = MODEL_SIZE
    expect(inp.image.length).toBe(3 * S * S)
    expect(inp.mask.length).toBe(S * S)
    expect(inp.gamma).toBe(1)
    const cx = Math.round(((box.x0 + box.x1) / 2 / reg.w) * S)
    const cy = Math.round(((box.y0 + box.y1) / 2 / reg.h) * S)
    expect(inp.mask[cy * S + cx]).toBe(1)
    expect(inp.mask[3 * S + 3]).toBe(0)
    const dark: Region = { w: reg.w, h: reg.h, data: reg.data.map((v) => v * 0.2) }
    const di = modelPrepare(dark, box, 1)
    expect(di.gamma).toBeLessThan(1)
    // 모델이 입력을 그대로 돌려줬다고 치면 원래 밝기로 돌아온다
    const back = modelFinish(dark, box, 1, 5, di, di.image)
    const i = (30 * dark.w + 30) * 3
    expect(Math.abs(back.rgb[i] - dark.data[i])).toBeLessThan(6)
    expect(back.alpha[(box.y0 + 5) * dark.w + box.x0 + 5]).toBe(1)
  })
})

describe('원본에 덮기', () => {
  const W = 64
  const H = 48
  const u8 = new Uint8Array(W * H * 4)
  for (let i = 0; i < W * H; i++) u8.set([i % 251, (i * 7) % 253, (i * 13) % 255, 255], i * 4)
  const img = { kind: 'bitmap', width: W, height: H, pixels: { type: 'u8', data: u8 }, baseExposure: 0, whiteLevel: 1, meta: {} } as unknown as DecodedImage
  it('8비트: 섞는 비율 0 은 원본 그대로, 네모 안은 새 값', () => {
    const r = { x0: 8, y0: 8, x1: 40, y1: 32 }
    const box = { x0: 16, y0: 14, x1: 30, y1: 24 }
    const w = r.x1 - r.x0
    const h = r.y1 - r.y0
    expect(readRegion(img, r, 1)[0]).toBe(u8[(8 * W + 8) * 4])
    const alpha = new Float32Array(w * h)
    alpha[(box.y0 - r.y0) * w + box.x0 - r.x0] = 1
    const rgb = new Float32Array(w * h * 3).fill(200)
    const patch = blendPatch(img, r, 1, { rgb, alpha, w, h }, box)
    expect(patch).not.toBeNull()
    if (!patch) return
    // 섞는 비율이 한 화소뿐이어도 네모는 다 덮는다
    expect([patch.x, patch.y, patch.width, patch.height]).toEqual([16, 14, 14, 10])
    expect(Array.from(patch.data.subarray(0, 4))).toEqual([200, 200, 200, 255])
    const orig = readSource(img, r)
    expect(orig.data[0]).toBe(u8[(8 * W + 8) * 4])
  })
  it('16비트 선형: 0점 · 기본 노출을 지켜 되돌린다', () => {
    const d = new Uint16Array(W * H * 3)
    for (let i = 0; i < d.length; i++) d[i] = 1000 + ((i * 97) % 30000)
    const raw = { kind: 'raw', width: W, height: H, pixels: { type: 'u16', data: d, channels: 3, linear: true, black: 1000 }, baseExposure: 1.5, whiteLevel: 4, meta: {} } as unknown as DecodedImage
    const r = { x0: 0, y0: 0, x1: 20, y1: 20 }
    const box = { x0: 4, y0: 4, x1: 10, y1: 10 }
    const reg = readRegion(raw, r, 1)
    const alpha = new Float32Array(400)
    for (let y = 2; y < 14; y++) for (let x = 2; x < 14; x++) alpha[y * 20 + x] = 0.5
    // 새 값 = 읽은 값 그대로 → 섞어도 원본과 같아야 한다
    const patch = blendPatch(raw, r, 1, { rgb: reg, alpha, w: 20, h: 20 }, box)
    expect(patch).not.toBeNull()
    if (!patch) return
    expect(patch.data).toBeInstanceOf(Float32Array)
    const orig = readSource(raw, { x0: patch.x, y0: patch.y, x1: patch.x + patch.width, y1: patch.y + patch.height })
    for (let i = 0; i < patch.data.length; i += 37) expect(Math.abs((patch.data[i] as number) - (orig.data[i] as number))).toBeLessThan(2e-4)
    expect(orig.data[0]).toBeCloseTo((d[(2 * W + 2) * 3] - 1000) / 64535, 6)
  })
})

describe('쌓기 · 범위 · 바닥', () => {
  const box = { x0: 150, y0: 120, x1: 250, y1: 160 }
  it('메우기: 번진 빛은 지우고, 옆의 다른 불빛은 남긴다', () => {
    // 간판(밝음) 둘레에 옅어지는 빛 + 네모 아래 18화소 떨어진 다른 등(간판만큼 밝음). 번진 빛을 볼 범위는 네모 밖 60화소
    const big = { x0: 150, y0: 100, x1: 330, y1: 200 }
    const w = 480
    const h = 420
    const data = new Float32Array(w * h * 3)
    const lamp = { x0: 120, y0: 218, x1: 360, y1: 400 }
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const dx = Math.max(big.x0 - x, 0, x - big.x1)
        const dy = Math.max(big.y0 - y, 0, y - big.y1)
        let v = 20 + 200 * Math.exp(-Math.hypot(dx, dy) / 6)
        if (x >= lamp.x0 && x < lamp.x1 && y >= lamp.y0 && y < lamp.y1) v = 220
        for (let c = 0; c < 3; c++) data[(y * w + x) * 3 + c] = v
      }
    const out = fillPlain({ w, h, data }, big, 1, 5)
    // 간판 옆 번진 빛(8화소 밖)은 지운다
    expect(out.alpha[150 * w + 142]).toBeGreaterThan(0.9)
    // 등은 남긴다(번진 빛을 볼 범위 60화소 안에 있어도 따라 들어가지 않는다)
    let touched = 0
    for (let y = big.y1 + 60; y < lamp.y1; y++) for (let x = lamp.x0 + 20; x < lamp.x1 - 20; x++) if (out.alpha[y * w + x] > 0) touched++
    expect(touched).toBe(0)
  })
  it('다른 네모 안은 쓰지도 건드리지도 않는다', () => {
    const reg = scene(400, 280, box, 4)
    // 네모 바로 위에 검정으로 덮인 다른 네모
    const other = { x0: 150, y0: 80, x1: 250, y1: 120 }
    for (let y = other.y0; y < other.y1; y++) for (let x = other.x0; x < other.x1; x++) for (let c = 0; c < 3; c++) reg.data[(y * reg.w + x) * 3 + c] = 0
    for (const out of [fillPlain(reg, box, 1, 11, [other]), blurBox(reg, box, 1, 50, [other]), mosaicBox(reg, box, 1, 50, [other])]) {
      for (let y = other.y0; y < other.y1; y++) for (let x = other.x0; x < other.x1; x++) expect(out.alpha[y * reg.w + x]).toBe(0)
      // 검정이 번져 들어오지 않는다(네모 맨 윗줄 밝기)
      let top = 0
      for (let x = box.x0 + 10; x < box.x1 - 10; x++) top += out.rgb[(box.y0 * reg.w + x) * 3 + 1]
      expect(top / (box.x1 - box.x0 - 20)).toBeGreaterThan(45)
    }
  })
  it('덮기: 앞서 덮은 것을 바탕으로 읽고, 다른 네모 안은 그대로 둔다', () => {
    const W = 64
    const H = 48
    const u8 = new Uint8Array(W * H * 4).fill(100)
    const img = { kind: 'bitmap', width: W, height: H, pixels: { type: 'u8', data: u8 }, baseExposure: 0, whiteLevel: 1, meta: {} } as unknown as DecodedImage
    const first = { x: 10, y: 10, width: 20, height: 10, data: new Uint8Array(20 * 10 * 4).fill(0) }
    const r = { x0: 0, y0: 0, x1: 64, y1: 48 }
    // 읽기: 덮인 곳은 덮인 값
    const reg = readRegion(img, r, 1, [first])
    expect(reg[(12 * W + 12) * 3]).toBe(0)
    expect(reg[(30 * W + 12) * 3]).toBe(100)
    const half = readRegion(img, r, 2, [first])
    expect(half[(6 * 32 + 6) * 3]).toBe(0)
    expect(readComposite(img, { x0: 8, y0: 8, x1: 12, y1: 12 }, [first]).data[(2 * 4 + 2) * 4]).toBe(0)
    // 섞기: 둘째 네모(20..30)가 조각 전체에 섞는 비율 1 을 내도 첫 네모 안은 그대로
    const box = { x0: 10, y0: 20, x1: 30, y1: 30 }
    const alpha = new Float32Array(W * H).fill(1)
    const rgb = new Float32Array(W * H * 3).fill(200)
    const patch = blendPatch(img, r, 1, { rgb, alpha, w: W, h: H }, box, [first], [{ x0: 10, y0: 10, x1: 30, y1: 20 }])
    expect(patch).not.toBeNull()
    if (!patch) return
    const at = (x: number, y: number): number => patch.data[((y - patch.y) * patch.width + (x - patch.x)) * 4] as number
    expect(at(15, 15)).toBe(0)
    expect(at(15, 25)).toBe(200)
    expect(at(40, 15)).toBe(200)
  })
  it('세기 0 에서도 글자가 안 읽히는 바닥', () => {
    // 짧은 변 40: 모자이크 칸은 짧은 변의 1/5 이상, 흐림은 1/4 이상
    expect(mosaicCell(100, 40, 0, 1)).toBeGreaterThanOrEqual(8)
    expect(blurSigma(100, 40, 0, 1)).toBeGreaterThanOrEqual(10)
    const reg = scene(400, 280, box, 0)
    const mid = (box.y0 + 20) * reg.w
    // 흐림: 줄무늬(6화소, 대비 80)가 세기 0 에서 한 자리 수로 준다
    expect(Math.abs(blurBox(reg, box, 1, 0).rgb[(mid + 200) * 3] - blurBox(reg, box, 1, 0).rgb[(mid + 206) * 3])).toBeLessThan(10)
  })
})
