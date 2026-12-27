// EXIF → ImageMeta (exifr)
import type { ImageMeta } from '../core/types'

export type ExifMeta = Partial<Pick<ImageMeta, 'make' | 'model' | 'lens' | 'iso' | 'shutter' | 'aperture' | 'focalLength' | 'takenAt'>>

const text = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined
  const s = v.replace(/\0/g, '').trim()
  return s || undefined
}

const positive = (v: unknown): number | undefined => {
  const n = typeof v === 'object' && v !== null ? Number((v as ArrayLike<unknown>)[0]) : Number(v)
  return Number.isFinite(n) && n > 0 ? n : undefined
}

/** "2026:05:17 14:23:05" (+ "+09:00") → ISO 8601. 시간대가 없으면 붙이지 않는다(찍은 곳 시각) */
export function exifDate(v: unknown, offset?: unknown): string | undefined {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 19)
  const s = text(v)
  if (!s) return undefined
  const m = /^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s)
  if (!m || m[1] === '0000') return undefined
  const off = text(offset)
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${off && /^[+-]\d{2}:\d{2}$/.test(off) ? off : ''}`
}

/** 초 단위 시각(LibRaw) → ISO 8601(시간대 없음) */
export function unixToLocalIso(seconds: number): string | undefined {
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined
  return new Date(seconds * 1000).toISOString().slice(0, 19)
}

const PICK = ['Make', 'Model', 'LensModel', 'LensMake', 'Lens', 'ISO', 'ExposureTime', 'FNumber', 'FocalLength', 'DateTimeOriginal', 'CreateDate', 'ModifyDate', 'OffsetTimeOriginal']

/** 파일(또는 그 바이트)에서 촬영 정보. 못 읽으면 빈 객체 */
export async function readExif(bytes: ArrayBuffer | Uint8Array | Blob): Promise<ExifMeta> {
  try {
    const exifr = await import('exifr')
    const t = await exifr.parse(bytes, {
      pick: PICK,
      tiff: true,
      exif: true,
      gps: false,
      ifd1: false,
      interop: false,
      makerNote: false,
      userComment: false,
      xmp: false,
      icc: false,
      iptc: false,
      jfif: false,
      reviveValues: false,
      translateValues: false,
      mergeOutput: true,
    })
    if (!t) return {}
    const out: ExifMeta = {}
    const set = <K extends keyof ExifMeta>(k: K, v: ExifMeta[K]): void => {
      if (v !== undefined) out[k] = v
    }
    set('make', text(t.Make))
    set('model', text(t.Model))
    set('lens', text(t.LensModel) ?? text(t.Lens))
    set('iso', positive(t.ISO))
    set('shutter', positive(t.ExposureTime))
    set('aperture', positive(t.FNumber))
    set('focalLength', positive(t.FocalLength))
    set('takenAt', exifDate(t.DateTimeOriginal ?? t.CreateDate ?? t.ModifyDate, t.OffsetTimeOriginal))
    return out
  } catch {
    // EXIF 없음 · 모르는 구조
    return {}
  }
}
