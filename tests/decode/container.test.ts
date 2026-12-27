import { describe, expect, it } from 'vitest'
import { jpegApp1, jpegEnd, jpegInfo, jpegOrientation, pickJpeg, scanContainer } from '../../src/decode/container'
import { sniff } from '../../src/decode/formats'
import { readAsset } from './helpers'

const buffer = (u8: Uint8Array): ArrayBuffer => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer

describe('scanContainer — NEF 구조', () => {
  it('SubIFD 의 JPEG 둘 + 메이커노트 미리보기를 찾고 원본(무손실)은 건너뛴다', async () => {
    const info = scanContainer(buffer(await readAsset('fake.nef')))
    expect(info.jpegs.map((j) => `${j.width}x${j.height}`)).toEqual(['240x160', '480x320', '900x600'])
    expect(info.orientation).toBe(8)
    expect(info.make).toBe('NIKON CORPORATION')
    expect(info.model).toBe('NIKON D750')
    expect([info.rawWidth, info.rawHeight]).toEqual([6032, 4032])
  })

  it('찾은 자리는 진짜 JPEG 이고 길이가 끝(EOI)과 맞다', async () => {
    const u8 = await readAsset('fake.nef')
    for (const j of scanContainer(buffer(u8)).jpegs) {
      expect(jpegInfo(u8, j.offset)).toMatchObject({ width: j.width, height: j.height })
      expect(jpegEnd(u8, j.offset)).toBe(j.offset + j.length)
    }
  })

  it('고르기: 바라는 크기 이상인 가장 작은 것, 없으면 가장 큰 것', async () => {
    const { jpegs } = scanContainer(buffer(await readAsset('fake.nef')))
    expect(pickJpeg(jpegs, 200)?.width).toBe(240)
    expect(pickJpeg(jpegs, 300)?.width).toBe(480)
    expect(pickJpeg(jpegs, 1400)?.width).toBe(900)
    expect(pickJpeg([], 100)).toBeUndefined()
  })
})

describe('scanContainer — 다른 그릇', () => {
  it('DNG: SubIFD 미리보기 + 원본 크기 + 방향', async () => {
    const a = scanContainer(buffer(await readAsset('scene.dng')))
    expect(a.jpegs.map((j) => `${j.width}x${j.height}`)).toEqual(['900x600'])
    expect([a.rawWidth, a.rawHeight, a.orientation]).toEqual([900, 600, 1])
    const b = scanContainer(buffer(await readAsset('rot.dng')))
    expect(b.orientation).toBe(6)
    expect([b.rawWidth, b.rawHeight]).toEqual([360, 240])
    const c = scanContainer(buffer(await readAsset('ramp.dng')))
    expect(c.jpegs).toEqual([])
    expect([c.rawWidth, c.rawHeight]).toEqual([512, 192])
  })

  it('RAF: 머리의 JPEG 자리', async () => {
    const info = scanContainer(buffer(await readAsset('fake.raf')))
    expect(info.jpegs.map((j) => `${j.width}x${j.height}@${j.offset}`)).toEqual(['480x320@160'])
  })

  it('CR3: THMB · PRVW 상자', async () => {
    const info = scanContainer(buffer(await readAsset('fake.cr3')))
    expect(info.jpegs.map((j) => `${j.width}x${j.height}`)).toEqual(['160x107', '480x320'])
  })

  it('RW2: JpgFromRaw 태그', async () => {
    const info = scanContainer(buffer(await readAsset('fake.rw2')))
    expect(info.jpegs.map((j) => `${j.width}x${j.height}`)).toEqual(['480x320'])
    expect(info.make).toBe('Panasonic')
  })

  it('구조로 못 찾으면 JPEG 표지를 훑는다(ORF)', async () => {
    const u8 = await readAsset('fake.orf')
    const info = scanContainer(buffer(u8))
    expect(info.jpegs.map((j) => `${j.width}x${j.height}`)).toEqual(['480x320'])
    expect(jpegEnd(u8, info.jpegs[0].offset)).toBe(info.jpegs[0].offset + info.jpegs[0].length)
  })

  it('깨진 · 짧은 · 엉뚱한 바이트에 터지지 않는다', async () => {
    expect(scanContainer(new ArrayBuffer(4)).jpegs).toEqual([])
    const junk = new Uint8Array(5000)
    for (let i = 0; i < junk.length; i++) junk[i] = (i * 131 + 7) & 255
    expect(scanContainer(junk.buffer).jpegs).toEqual([])
    // TIFF 머리 + 범위 밖 오프셋
    const bad = new Uint8Array(64)
    bad.set([0x49, 0x49, 0x2a, 0, 0xff, 0xff, 0xff, 0x7f])
    expect(scanContainer(bad.buffer).jpegs).toEqual([])
    // 자기 자신을 가리키는 IFD 사슬
    const loop = new Uint8Array(64)
    loop.set([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x00, 0x01, 3, 0, 1, 0, 0, 0, 5, 0, 0, 0, 8, 0, 0, 0])
    expect(scanContainer(loop.buffer).jpegs).toEqual([])
    // 앞부분만 남은 NEF
    const cut = (await readAsset('fake.nef')).slice(0, 900)
    expect(() => scanContainer(buffer(cut))).not.toThrow()
  })
})

describe('JPEG 도우미', () => {
  it('EXIF 방향과 APP1 본문', async () => {
    const u8 = await readAsset('exif.jpg')
    expect(jpegOrientation(u8)).toBe(6)
    const app1 = jpegApp1(u8)!
    expect(String.fromCharCode(...app1.subarray(0, 4))).toBe('Exif')
    expect(jpegInfo(u8, 0)).toMatchObject({ width: 300, height: 450, sof: 0 })
    expect(jpegEnd(u8, 0)).toBe(u8.length)
  })

  it('EXIF 가 없는 JPEG 은 방향 0', async () => {
    const u8 = await readAsset('fake.raf')
    expect(jpegOrientation(u8, 160)).toBe(0)
    expect(jpegApp1(u8, 160)).toBeUndefined()
    expect(jpegInfo(u8, 0)).toBeNull()
  })
})

describe('sniff', () => {
  const head = async (name: string): Promise<Uint8Array> => (await readAsset(name)).slice(0, 4096)
  it('머리 바이트로 형식을 고른다', async () => {
    expect(sniff(await head('scene.dng'), 'a.dng')).toMatchObject({ family: 'raw', format: 'DNG', tiffLike: true })
    expect(sniff(await head('fake.nef'), 'DSC_0001.NEF')).toMatchObject({ family: 'raw', format: 'NEF' })
    expect(sniff(await head('fake.raf'), 'a.raf')).toMatchObject({ family: 'raw', format: 'RAF', tiffLike: false })
    expect(sniff(await head('fake.cr3'), 'a.cr3')).toMatchObject({ family: 'raw', format: 'CR3' })
    expect(sniff(await head('fake.rw2'), 'a.rw2')).toMatchObject({ family: 'raw', format: 'RW2' })
    expect(sniff(await head('fake.orf'), 'a.orf')).toMatchObject({ family: 'raw', format: 'ORF' })
    expect(sniff(await head('scene.heic'), 'a.heic')).toMatchObject({ family: 'heif', format: 'HEIC' })
    expect(sniff(await head('deep.png'), 'a.png')).toMatchObject({ family: 'bitmap', format: 'PNG' })
    expect(sniff(await head('deep.tif'), 'a.tif')).toMatchObject({ family: 'tiff', format: 'TIFF' })
    expect(sniff(await head('exif.jpg'), 'a.jpg')).toMatchObject({ family: 'bitmap', format: 'JPEG' })
  })

  it('확장자가 틀려도 머리가 이긴다 · 머리를 모르면 확장자', async () => {
    expect(sniff(await head('exif.jpg'), 'wrong.png').format).toBe('JPEG')
    expect(sniff(await head('scene.heic'), 'IMG_0001.jpg').family).toBe('heif')
    // 확장자 없는 TIFF 머리 → RAW 로 먼저 열어 본다(안 되면 워커가 TIFF 로)
    expect(sniff(await head('deep.tif'), 'noext')).toMatchObject({ family: 'raw', tiffLike: true })
    expect(sniff(new Uint8Array(16), 'a.x3f')).toMatchObject({ family: 'raw', format: 'X3F' })
    expect(sniff(new Uint8Array(16), 'a.txt').family).toBe('unknown')
  })
})
