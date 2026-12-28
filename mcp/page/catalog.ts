// 목록 · 범위 한 곳 — 앱(src)의 자료에서만 만든다. DOM 을 쓰지 않는다(빌드 때 node 에서도 읽는다)
import { AUTO_CONCEPTS, DEFAULT_CONCEPT } from '../../src/auto/concepts'
import { STRENGTH } from '../../src/auto/constants'
import { SLIDERS } from '../../src/core/defaults'
import { ALL_EXT } from '../../src/decode/formats'
import { DEFAULT_SETTINGS, EDGE_MAX, FORMATS, FORMAT_ORDER, MP_MAX, MP_MIN, PERCENT_MAX, PERCENT_MAX_UP, PERCENT_MIN, QUALITY_MAX, QUALITY_MIN, sanitizeSettings, type ExportSettings } from '../../src/export/settings'
import { LOOKS, LOOK_GROUPS } from '../../src/looks/catalog'

/** 도구가 받는 크기 방식 → 앱 설정(ExportSettings) 조각 */
export const SIZE_MODES = {
  original: { ko: '원본 크기', en: 'Original size', needs: [] },
  long_edge: { ko: '긴 변 화소', en: 'Long edge in pixels', needs: ['value'] },
  short_edge: { ko: '짧은 변 화소', en: 'Short edge in pixels', needs: ['value'] },
  width: { ko: '가로 화소', en: 'Width in pixels', needs: ['value'] },
  height: { ko: '세로 화소', en: 'Height in pixels', needs: ['value'] },
  percent: { ko: '비율 %', en: 'Percent of original', needs: ['value'] },
  megapixels: { ko: '메가픽셀 상한', en: 'Megapixel cap', needs: ['value'] },
  pixels: { ko: '가로 × 세로 고정(fit: inside 안에 맞춤 · cover 채우고 자름 · contain 여백)', en: 'Fixed width × height (fit: inside, cover or contain)', needs: ['width', 'height'] },
} as const

export type SizeModeId = keyof typeof SIZE_MODES

export interface SizeInput {
  mode: SizeModeId
  value?: number
  width?: number
  height?: number
  fit?: ExportSettings['fit']
  upscale?: boolean
}

export interface ExportInput {
  format?: ExportSettings['format']
  quality?: number
  size?: SizeInput
  strip_gps?: boolean
  keep_exif?: boolean
}

/** 붙임말: <이름>_edit.<확장자> */
export const SUFFIX = '_edit'
/** 미리보기 긴 변 · 품질 */
export const PREVIEW_EDGE = 1024
export const PREVIEW_QUALITY = 82

const ABS_KIND = { long_edge: 'long', short_edge: 'short', width: 'width', height: 'height' } as const

/** 도구 입력 → 앱 내보내기 설정(범위는 앱의 sanitizeSettings 가 자른다) */
export function toSettings(input: ExportInput = {}): ExportSettings {
  const size = input.size ?? { mode: 'original' as const }
  const raw: Partial<ExportSettings> = { suffix: SUFFIX, upscale: !!size.upscale }
  if (input.format) raw.format = input.format
  if (input.quality !== undefined) raw.quality = input.quality
  if (input.keep_exif !== undefined) raw.keepExif = input.keep_exif
  if (input.strip_gps !== undefined) raw.stripGps = input.strip_gps
  switch (size.mode) {
    case 'original':
      raw.sizeMode = 'original'
      break
    case 'percent':
      raw.sizeMode = 'percent'
      raw.percent = size.value
      break
    case 'megapixels':
      raw.sizeMode = 'absolute'
      raw.absKind = 'mp'
      raw.megapixels = size.value
      break
    case 'pixels':
      raw.sizeMode = 'fixed'
      raw.fixedW = size.width
      raw.fixedH = size.height
      raw.fit = size.fit ?? 'inside'
      break
    default:
      raw.sizeMode = 'absolute'
      raw.absKind = ABS_KIND[size.mode]
      raw.absPixels = size.value
  }
  return sanitizeSettings(raw, { ...DEFAULT_SETTINGS, suffix: SUFFIX })
}

/** adjust 로 받는 값(편집값 경로) — 범위는 SLIDERS 에서 */
export const ADJUST_PATHS = [
  'wb.temp',
  'wb.tint',
  'light.exposure',
  'light.contrast',
  'light.highlights',
  'light.shadows',
  'light.whites',
  'light.blacks',
  'presence.texture',
  'presence.clarity',
  'presence.dehaze',
  'presence.vibrance',
  'presence.saturation',
  'detail.sharpen',
  'detail.noise',
  'detail.colorNoise',
  'effects.vignette',
  'effects.fade',
] as const

/** grain 입력 이름 → 편집값 경로 */
export const GRAIN_PATHS = { amount: 'effects.grain', size: 'effects.grainSize', rough: 'effects.grainRough' } as const

export const GEOMETRY_PATHS = { straighten: 'geometry.straighten', vertical: 'geometry.vertical', horizontal: 'geometry.horizontal' } as const

const range = (path: string): { min: number; max: number; def: number } => {
  const s = SLIDERS[path]
  return { min: s.min, max: s.max, def: s.def }
}

export function buildCatalog() {
  return {
    concepts: AUTO_CONCEPTS.map((c) => ({ id: c.id, name: c.name, desc: c.desc })),
    defaultConcept: DEFAULT_CONCEPT,
    autoStrength: { min: STRENGTH.MIN, max: STRENGTH.MAX, def: STRENGTH.DEFAULT },
    lookGroups: LOOK_GROUPS,
    looks: LOOKS.map((l) => ({ id: l.id, group: l.group, name: l.name, ...(l.desc ? { desc: l.desc } : {}) })),
    lookAmount: range('look.strength'),
    formats: FORMAT_ORDER.map((id) => ({ id, ext: FORMATS[id].ext, label: FORMATS[id].label, lossy: FORMATS[id].lossy, mime: FORMATS[id].mime })),
    sizeModes: SIZE_MODES,
    limits: { quality: { min: QUALITY_MIN, max: QUALITY_MAX, def: DEFAULT_SETTINGS.quality }, percent: { min: PERCENT_MIN, max: PERCENT_MAX, maxUpscale: PERCENT_MAX_UP }, edge: { min: 1, max: EDGE_MAX }, megapixels: { min: MP_MIN, max: MP_MAX } },
    fits: ['inside', 'cover', 'contain'] as const,
    adjust: Object.fromEntries(ADJUST_PATHS.map((p) => [p, range(p)])),
    grain: Object.fromEntries(Object.entries(GRAIN_PATHS).map(([k, p]) => [k, range(p)])),
    geometry: Object.fromEntries(Object.entries(GEOMETRY_PATHS).map(([k, p]) => [k, range(p)])),
    extensions: [...ALL_EXT],
    suffix: SUFFIX,
    previewEdge: PREVIEW_EDGE,
  }
}

export type Catalog = ReturnType<typeof buildCatalog>
