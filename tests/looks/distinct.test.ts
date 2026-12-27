// 필터끼리 겹치지 않는지 — 어림 계산(sim.ts)으로 본다. 엔진 결과가 아니다
import { describe, expect, it } from 'vitest'
import { defaultParams } from '../../src/core/defaults'
import { LOOKS, resolveParams } from '../../src/looks'
import { chart, meanDiff, simulate, stats, type SimImage } from './sim'

// node 형식 선언이 없어 쓰는 만큼만 적는다
declare const process: { env: Record<string, string | undefined> }
interface Fs {
  existsSync(path: string): boolean
  mkdirSync(path: string, opts: { recursive: boolean }): void
  readFileSync(path: string): Uint8Array
  writeFileSync(path: string, data: Uint8Array | string): void
}
const FS_MODULE = 'node:fs'
const loadFs = async (): Promise<Fs> => (await import(/* @vite-ignore */ FS_MODULE)) as Fs

const SHEET = !!process.env.LOOKS_SHEET
const OUT = 'tests/out/looks'
// 화소 평균 차(0..1). 0.01 ≈ 8비트 2.5단
const MIN_FROM_ORIGINAL = 0.01
const MIN_BETWEEN = 0.012

const render = (img: SimImage, id: string | null, strength = 100): SimImage => {
  const p = defaultParams()
  p.look = { id, strength }
  return simulate(img, resolveParams(p, { linearSource: false }))
}

function readPpm(buf: Uint8Array): SimImage {
  // P6 머리말: P6 \n W H \n 255 \n
  let pos = 0
  const tokens: string[] = []
  while (tokens.length < 4) {
    let s = ''
    while (buf[pos] > 32) s += String.fromCharCode(buf[pos++])
    pos++
    if (s) tokens.push(s)
  }
  const width = Number(tokens[1])
  const height = Number(tokens[2])
  const data = new Float32Array(width * height * 3)
  for (let i = 0; i < data.length; i++) data[i] = buf[pos + i] / 255
  return { width, height, data }
}

function toPpm(img: SimImage): Uint8Array {
  const head = new TextEncoder().encode(`P6\n${img.width} ${img.height}\n255\n`)
  const out = new Uint8Array(head.length + img.data.length)
  out.set(head)
  for (let i = 0; i < img.data.length; i++) out[head.length + i] = Math.round(img.data[i] * 255)
  return out
}

function nearestPairs(outs: { look: { id: string }; out: SimImage }[]): { a: string; b: string; d: number }[] {
  const pairs: { a: string; b: string; d: number }[] = []
  for (let i = 0; i < outs.length; i++)
    for (let j = i + 1; j < outs.length; j++) pairs.push({ a: outs[i].look.id, b: outs[j].look.id, d: meanDiff(outs[i].out, outs[j].out) })
  return pairs.sort((x, y) => x.d - y.d)
}

describe('필터 구별(어림 계산)', () => {
  const img = chart()
  const original = render(img, null)
  const outs = LOOKS.map((l) => ({ look: l, out: render(img, l.id) }))

  it('필터 없음 = 원본', () => {
    expect(meanDiff(original, img)).toBeLessThan(0.002)
  })

  it('모든 필터가 원본과 눈에 띄게 다르다', () => {
    for (const { look, out } of outs) expect(meanDiff(out, original), look.id).toBeGreaterThan(MIN_FROM_ORIGINAL)
  })

  it('어느 두 필터도 거의 같지 않다', () => {
    const pairs = nearestPairs(outs)
    expect(pairs[0].d, `${pairs[0].a} ~ ${pairs[0].b}`).toBeGreaterThan(MIN_BETWEEN)
  })

  it('흑백 필터는 색이 없거나 한 가지 톤', () => {
    for (const { look, out } of outs) {
      if (look.group !== 'mono') continue
      // 무채색 원본 대비 남은 색 차(조색 필터는 조금 남는다)
      expect(stats(out).chroma, look.id).toBeLessThan(0.12)
    }
  })

  it('세기를 올리면 원본에서 더 멀어진다', () => {
    for (const { look } of outs) {
      const d50 = meanDiff(render(img, look.id, 50), original)
      const d100 = meanDiff(render(img, look.id, 100), original)
      const d150 = meanDiff(render(img, look.id, 150), original)
      expect(d50, look.id).toBeLessThan(d100)
      expect(d100, look.id).toBeLessThanOrEqual(d150 + 1e-6)
    }
  })

  it('이름대로 색이 기운다', () => {
    const base = stats(original)
    const of = (id: string) => stats(outs.find((o) => o.look.id === id)!.out)
    // 따뜻하게 = 빨강↑ 파랑↓, 시원하게 = 반대
    expect(of('basic-warm').r - of('basic-warm').b).toBeGreaterThan(base.r - base.b)
    expect(of('basic-cool').r - of('basic-cool').b).toBeLessThan(base.r - base.b)
    expect(of('basic-vivid').chroma).toBeGreaterThan(base.chroma)
    expect(of('cine-bleach').chroma).toBeLessThan(base.chroma)
    expect(of('bw-noir').luma).toBeLessThan(of('bw-neutral').luma)
    expect(of('por-airy').luma).toBeGreaterThan(base.luma)
    // 조색: 세피아는 빨강 > 파랑, 청사진은 파랑 > 빨강
    expect(of('bw-sepia').r).toBeGreaterThan(of('bw-sepia').b)
    expect(of('bw-cyanotype').b).toBeGreaterThan(of('bw-cyanotype').r)
    expect(of('bw-selenium').b).toBeGreaterThan(of('bw-selenium').g)
  })

  // LOOKS_SHEET=1 이면 필터별 그림을 tests/out/looks/ 에 써 눈으로 본다
  it.runIf(SHEET)('견본 쓰기', async () => {
    const fs = await loadFs()
    fs.mkdirSync(OUT, { recursive: true })
    const scenePath = `${OUT}/scene-small.ppm`
    const src = fs.existsSync(scenePath) ? readPpm(fs.readFileSync(scenePath)) : chart(240, 160)
    fs.writeFileSync(`${OUT}/_original.ppm`, toPpm(render(src, null)))
    for (const l of LOOKS) fs.writeFileSync(`${OUT}/${l.id}.ppm`, toPpm(render(src, l.id)))
    fs.writeFileSync(`${OUT}/order.json`, JSON.stringify(LOOKS.map((l) => ({ id: l.id, group: l.group, ko: l.name.ko, en: l.name.en }))))
    const lines = [
      '원본과의 차(작은 순)',
      ...outs.map((o) => ({ id: o.look.id, d: meanDiff(o.out, original) })).sort((a, b) => a.d - b.d).slice(0, 8).map((o) => `${o.id} ${o.d.toFixed(4)}`),
      '',
      '가까운 쌍',
      ...nearestPairs(outs).slice(0, 15).map((p) => `${p.a} ~ ${p.b} ${p.d.toFixed(4)}`),
    ]
    fs.writeFileSync(`${OUT}/pairs.txt`, lines.join('\n'))
  })
})
