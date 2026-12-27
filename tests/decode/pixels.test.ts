import { describe, expect, it } from 'vitest'
import { linearToSrgb, srgbToLinear } from '../../src/core/color'
import { convertColor, iccColor, nclxColor, needsConversion, primariesMatrix, SRGB_INFO, transferToLinear } from '../../src/decode/colorspace'
import { heifExifTiff, heifProps } from '../../src/decode/heif'
import { exifDate, unixToLocalIso } from '../../src/decode/meta'
import { decodePng16, pngBitDepth } from '../../src/decode/png16'
import { fitEdge, shrinkArea } from '../../src/decode/resize'
import { decodeTiff, lzwDecode } from '../../src/decode/tiff'
import { readAsset, readExpected } from './helpers'

describe('줄이기', () => {
  it('fitEdge', () => {
    expect(fitEdge(900, 600, 300)).toEqual({ width: 300, height: 200, shrink: true })
    expect(fitEdge(900, 600, 0)).toEqual({ width: 900, height: 600, shrink: false })
    expect(fitEdge(200, 100, 300).shrink).toBe(false)
    expect(fitEdge(8256, 5504, 2560)).toEqual({ width: 2560, height: 1707, shrink: true })
  })

  it('넓이 평균: 평균값이 지켜지고 정수 배는 정확하다', () => {
    const w = 8
    const h = 4
    const src = new Uint16Array(w * h * 3)
    for (let i = 0; i < w * h; i++) src.set([i * 100, 40000, (i % 2) * 60000], i * 3)
    const out = shrinkArea(src, w, h, 3, 4, 2)
    expect(out.length).toBe(4 * 2 * 3)
    // 첫 칸 = 화소 0, 1, 8, 9 의 평균
    expect(out[0]).toBe(Math.round((0 + 100 + 800 + 900) / 4))
    expect(out[1]).toBe(40000)
    expect(out[2]).toBe(30000)
  })

  it('정수 배가 아니어도 전체 평균이 같다', () => {
    const w = 37
    const h = 23
    const src = new Uint16Array(w * h * 3)
    let sum = 0
    for (let i = 0; i < src.length; i += 3) {
      src[i] = (i * 7919) % 65536
      sum += src[i]
    }
    const out = shrinkArea(src, w, h, 3, 10, 6)
    let s2 = 0
    for (let i = 0; i < out.length; i += 3) s2 += out[i]
    expect(s2 / 60 / (sum / (w * h))).toBeCloseTo(1, 2)
  })

  it('8비트 · 키우기는 그대로', () => {
    const src = new Uint8ClampedArray([10, 20, 30, 255, 30, 40, 50, 255])
    const out = shrinkArea(src, 2, 1, 4, 1, 1)
    expect(Array.from(out)).toEqual([20, 30, 40, 255])
    expect(out).toBeInstanceOf(Uint8ClampedArray)
    expect(shrinkArea(src, 2, 1, 4, 4, 2)).toBe(src)
  })
})

describe('색 공간', () => {
  it('sRGB 원색 행렬', () => {
    const m = primariesMatrix(0.64, 0.33, 0.3, 0.6, 0.15, 0.06, 0.3127, 0.329)
    expect(m[3]).toBeCloseTo(0.2126, 3)
    expect(m[4]).toBeCloseTo(0.7152, 3)
    expect(m[5]).toBeCloseTo(0.0722, 3)
  })

  it('nclx: sRGB 는 바꿀 것 없음, Display P3 는 행렬', () => {
    expect(needsConversion(nclxColor(1, 13))).toBe(false)
    expect(needsConversion(nclxColor(2, 2))).toBe(false)
    const p3 = nclxColor(12, 13)
    expect(p3.name).toBe('Display P3')
    // P3 → sRGB 의 알려진 값
    expect(p3.matrix![0]).toBeCloseTo(1.2249, 3)
    expect(p3.matrix![1]).toBeCloseTo(-0.2247, 3)
    expect(p3.matrix![4]).toBeCloseTo(1.0421, 3)
    expect(p3.matrix![8]).toBeCloseTo(1.0982, 3)
    expect(nclxColor(9, 18)).toMatchObject({ hdr: true, name: 'BT.2020 HLG' })
    expect(nclxColor(9, 16).transfer.kind).toBe('pq')
  })

  it('P3 의 순색은 sRGB 밖 → 잘리고, 회색은 그대로', () => {
    const src = new Uint8Array([255, 0, 0, 128, 128, 128, 0, 255, 0])
    const out = convertColor(src, 3, 255, nclxColor(12, 13))
    expect(out.linear).toBe(false)
    expect(out.data[0]).toBe(65535)
    expect(out.data[1]).toBe(0)
    expect(Math.abs(out.data[3] - 128 * 257)).toBeLessThan(40)
    expect(Math.abs(out.data[4] - 128 * 257)).toBeLessThan(40)
    expect(out.data[7]).toBe(65535)
  })

  it('sRGB 는 범위만 넓힌다(8비트 255 → 65535, 10비트 1023 → 65535)', () => {
    expect(Array.from(convertColor(new Uint8Array([0, 128, 255]), 3, 255, SRGB_INFO).data)).toEqual([0, 128 * 257, 65535])
    expect(Array.from(convertColor(new Uint16Array([0, 512, 1023, 1023]), 4, 1023, SRGB_INFO).data)).toEqual([0, Math.round((512 * 65535) / 1023), 65535, 65535])
  })

  it('HDR(PQ · HLG)은 선형 + 여유로', () => {
    const hlg = nclxColor(1, 18)
    // HLG 75% 신호 = 기준 흰색 → 2^baseExposure 를 곱하면 1.0
    const out = convertColor(new Uint16Array([768, 768, 768, 1023, 1023, 1023]), 3, 1023, hlg)
    expect(out.linear).toBe(true)
    expect(out.whiteLevel).toBe(8)
    expect((out.data[0] / 65535) * Math.pow(2, out.baseExposure)).toBeCloseTo(1, 1)
    // 가장 밝은 신호는 기준 흰색의 3.8배쯤
    expect((out.data[3] / 65535) * 8).toBeGreaterThan(3.5)
    expect(transferToLinear({ kind: 'pq' }, 0.58)).toBeCloseTo(203 / 10000, 2)
    expect(transferToLinear({ kind: 'hlg' }, 0.5)).toBeCloseTo(1 / 12, 4)
  })

  it('ICC: Display P3(행렬 + sRGB 곡선) → nclx 12 와 같은 행렬', async () => {
    const u8 = await readAsset('p3icc.heic')
    const color = heifProps(u8).color
    expect(color.name).toBe('Display P3')
    expect(color.transfer.kind).toBe('srgb')
    const ref = nclxColor(12, 13).matrix!
    color.matrix!.forEach((v, i) => expect(v).toBeCloseTo(ref[i], 2))
  })

  it('ICC 가 아니면 null', () => {
    expect(iccColor(new Uint8Array(200))).toBeNull()
    expect(iccColor(new Uint8Array(10))).toBeNull()
  })

  it('곡선 꼴: 감마 · 표', () => {
    expect(transferToLinear({ kind: 'gamma', gamma: 2.2 }, 0.5)).toBeCloseTo(Math.pow(0.5, 2.2), 6)
    const table = new Float32Array(256)
    for (let i = 0; i < 256; i++) table[i] = srgbToLinear(i / 255)
    expect(transferToLinear({ kind: 'table', table }, 0.5)).toBeCloseTo(srgbToLinear(0.5), 4)
    expect(linearToSrgb(transferToLinear({ kind: 'srgb' }, 0.3))).toBeCloseTo(0.3, 6)
  })
})

describe('HEIC 머리', () => {
  it('비트 수 · 색 정보', async () => {
    expect(heifProps(await readAsset('scene.heic'))).toMatchObject({ bits: 8, color: { matrix: null } })
    expect(heifProps(await readAsset('ten.heic')).bits).toBe(10)
    expect(heifProps(await readAsset('p3.heic')).color.name).toBe('Display P3')
    expect(heifProps(new Uint8Array(100))).toMatchObject({ bits: 8 })
  })

  it('EXIF 항목의 TIFF 바이트', async () => {
    const tiff = heifExifTiff(await readAsset('rot.heic'))!
    expect(String.fromCharCode(tiff[0], tiff[1])).toMatch(/II|MM/)
    expect(new TextDecoder().decode(tiff)).toContain('Test Phone')
    expect(heifExifTiff(await readAsset('scene.heic'))).toBeUndefined()
    expect(heifExifTiff(new Uint8Array(64))).toBeUndefined()
  })
})

describe('16비트 PNG · TIFF', () => {
  it('PNG: 줄 거르기 다섯 가지 + IDAT 여러 조각', async () => {
    const exp = await readExpected()
    const u8 = await readAsset('deep.png')
    expect(pngBitDepth(u8)).toBe(16)
    const img = (await decodePng16(u8))!
    expect([img.width, img.height, img.channels]).toEqual([...exp.deepSize, 3])
    for (const [x, y, v] of exp.deepPoints) expect(Array.from(img.data.subarray((y * img.width + x) * 3, (y * img.width + x) * 3 + 3))).toEqual(v)
    expect(img.color.transfer.kind).toBe('srgb')
  })

  it('PNG 가 아니거나 8비트면 null', async () => {
    expect(pngBitDepth(await readAsset('exif.jpg'))).toBe(0)
    expect(await decodePng16(await readAsset('exif.jpg'))).toBeNull()
  })

  it('TIFF: LZW · Deflate(가로 예측) · 무압축이 같은 화소', async () => {
    const exp = await readExpected()
    for (const name of ['deep.tif', 'deep-zip.tif']) {
      const img = (await decodeTiff(await readAsset(name)))!
      expect([img.width, img.height, img.channels, img.bits, img.orientation]).toEqual([...exp.deepSize, 3, 16, 1])
      for (const [x, y, v] of exp.deepPoints) expect(Array.from(img.data.subarray((y * img.width + x) * 3, (y * img.width + x) * 3 + 3))).toEqual(v)
    }
    const raw = (await decodeTiff(await readAsset('deep-raw.tif')))!
    expect([raw.width, raw.height]).toEqual([exp.deepSize[0], 64])
    const [x, y, v] = exp.deepPoints[1]
    expect(Array.from(raw.data.subarray((y * raw.width + x) * 3, (y * raw.width + x) * 3 + 3))).toEqual(v)
  })

  it('TIFF: 못 다루는 꼴은 null, RAW 그릇은 IFD0 썸네일만 읽힌다', async () => {
    // NEF 는 TIFF 라서 IFD0 의 작은 RGB 그림이 읽힌다 — 워커는 RAW 를 이 길로 보내지 않는다
    expect(await decodeTiff(await readAsset('fake.nef'))).toMatchObject({ width: 64, height: 43, bits: 8, orientation: 8 })
    expect(await decodeTiff(await readAsset('ramp.dng'))).toBeNull()
    expect(await decodeTiff(await readAsset('exif.jpg'))).toBeNull()
    expect(await decodeTiff(new Uint8Array(8))).toBeNull()
  })

  it('LZW: 지우기 코드 · 아직 없는 코드', () => {
    // "ABABABA" → 256(지움) 65 66 258 260 257(끝), 9비트씩
    const codes = [256, 65, 66, 258, 260, 257]
    const bytes: number[] = []
    let acc = 0
    let n = 0
    for (const c of codes) {
      acc = (acc << 9) | c
      n += 9
      while (n >= 8) {
        bytes.push((acc >> (n - 8)) & 255)
        n -= 8
      }
    }
    if (n > 0) bytes.push((acc << (8 - n)) & 255)
    expect(new TextDecoder().decode(lzwDecode(Uint8Array.from(bytes), 7))).toBe('ABABABA')
  })
})

describe('시각', () => {
  it('EXIF 시각 → ISO 8601', () => {
    expect(exifDate('2026:05:17 14:23:05')).toBe('2026-05-17T14:23:05')
    expect(exifDate('2026:05:17 14:23:05', '+09:00')).toBe('2026-05-17T14:23:05+09:00')
    expect(exifDate('0000:00:00 00:00:00')).toBeUndefined()
    expect(exifDate('')).toBeUndefined()
    expect(unixToLocalIso(1779027785)).toBe('2026-05-17T14:23:05')
    expect(unixToLocalIso(0)).toBeUndefined()
  })
})
