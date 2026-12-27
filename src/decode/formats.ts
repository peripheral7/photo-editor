// 형식 판별 — 확장자 + 머리 바이트

export const RAW_EXT = [
  'nef', 'nrw', 'cr2', 'cr3', 'crw', 'arw', 'srf', 'sr2', 'raf', 'dng', 'orf', 'ori', 'rw2', 'raw', 'rwl', 'pef', 'ptx', 'srw',
  'x3f', 'erf', 'kdc', 'dcr', 'k25', 'mrw', '3fr', 'fff', 'iiq', 'mef', 'mos', 'mdc', 'gpr', 'bay', 'cap', 'eip', 'dcs', 'drf', 'rwz', 'sti',
] as const
export const HEIF_EXT = ['heic', 'heif', 'hif'] as const
export const BITMAP_EXT = ['jpg', 'jpeg', 'jpe', 'jfif', 'png', 'webp', 'avif', 'gif', 'bmp'] as const
export const TIFF_EXT = ['tif', 'tiff'] as const

export const ALL_EXT: readonly string[] = [...BITMAP_EXT, ...HEIF_EXT, ...TIFF_EXT, ...RAW_EXT]

export type Family = 'raw' | 'heif' | 'bitmap' | 'tiff' | 'unknown'

export interface Sniff {
  family: Family
  /** 'JPEG' 'NEF' 'HEIC' … */
  format: string
  /** TIFF 머리(확장자가 RAW 가 아니면 일반 TIFF 일 수도 있다) */
  tiffLike: boolean
}

export function extOf(name: string): string {
  const i = name.lastIndexOf('.')
  return i < 0 ? '' : name.slice(i + 1).toLowerCase()
}

const has = (list: readonly string[], ext: string): boolean => list.includes(ext)

const ascii = (b: Uint8Array, off: number, len: number): string => {
  let s = ''
  for (let i = off; i < off + len && i < b.length; i++) s += String.fromCharCode(b[i])
  return s
}

const HEIF_BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1', 'miaf']
const BITMAP_LABEL: Record<string, string> = { jpg: 'JPEG', jpeg: 'JPEG', jpe: 'JPEG', jfif: 'JPEG', png: 'PNG', webp: 'WebP', avif: 'AVIF', gif: 'GIF', bmp: 'BMP' }

/** 머리 바이트(64바이트 넘게)와 이름으로 형식을 고른다. 머리가 확장자보다 앞선다 */
export function sniff(head: Uint8Array, name: string): Sniff {
  const ext = extOf(name)
  const rawLabel = has(RAW_EXT, ext) ? ext.toUpperCase() : 'RAW'
  const b = head
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { family: 'bitmap', format: 'JPEG', tiffLike: false }
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') return { family: 'bitmap', format: 'PNG', tiffLike: false }
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return { family: 'bitmap', format: 'WebP', tiffLike: false }
  if (ascii(b, 0, 4) === 'GIF8') return { family: 'bitmap', format: 'GIF', tiffLike: false }
  if (ascii(b, 4, 4) === 'ftyp') {
    const brands = [ascii(b, 8, 4)]
    const size = Math.min(((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0, b.length)
    for (let o = 16; o + 4 <= size; o += 4) brands.push(ascii(b, o, 4))
    if (brands[0] === 'crx ') return { family: 'raw', format: 'CR3', tiffLike: false }
    if (brands[0] === 'avif' || brands[0] === 'avis') return { family: 'bitmap', format: 'AVIF', tiffLike: false }
    if (HEIF_BRANDS.includes(brands[0])) return { family: 'heif', format: ext === 'heif' || ext === 'hif' ? 'HEIF' : 'HEIC', tiffLike: false }
    if (brands.includes('avif')) return { family: 'bitmap', format: 'AVIF', tiffLike: false }
    if (brands.some((x) => HEIF_BRANDS.includes(x))) return { family: 'heif', format: 'HEIC', tiffLike: false }
  }
  if (ascii(b, 0, 15) === 'FUJIFILMCCD-RAW') return { family: 'raw', format: 'RAF', tiffLike: false }
  if (ascii(b, 0, 4) === 'FOVb') return { family: 'raw', format: 'X3F', tiffLike: false }
  const tiffMagic = (ascii(b, 0, 2) === 'II' && b[2] === 0x2a && b[3] === 0) || (ascii(b, 0, 2) === 'MM' && b[2] === 0 && b[3] === 0x2a)
  if (tiffMagic) {
    if (has(TIFF_EXT, ext)) return { family: 'tiff', format: 'TIFF', tiffLike: true }
    return { family: 'raw', format: rawLabel, tiffLike: true }
  }
  const orf = ascii(b, 0, 4)
  if (orf === 'IIRO' || orf === 'IIRS' || orf === 'MMOR') return { family: 'raw', format: has(RAW_EXT, ext) ? rawLabel : 'ORF', tiffLike: true }
  if (ascii(b, 0, 2) === 'II' && b[2] === 0x55 && b[3] === 0) return { family: 'raw', format: has(RAW_EXT, ext) ? rawLabel : 'RW2', tiffLike: true }
  if (has(RAW_EXT, ext)) return { family: 'raw', format: rawLabel, tiffLike: false }
  if (has(HEIF_EXT, ext)) return { family: 'heif', format: 'HEIC', tiffLike: false }
  if (has(TIFF_EXT, ext)) return { family: 'tiff', format: 'TIFF', tiffLike: false }
  if (has(BITMAP_EXT, ext)) return { family: 'bitmap', format: BITMAP_LABEL[ext], tiffLike: false }
  if (ascii(b, 0, 2) === 'BM') return { family: 'bitmap', format: 'BMP', tiffLike: false }
  return { family: 'unknown', format: ext.toUpperCase() || '?', tiffLike: false }
}
