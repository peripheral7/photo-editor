// 내보내기 설정: 규격 · 고치기 · 이전 값 · 자주 쓰는 값(localStorage)
import type { LocalText } from '../core/types'

export type ExportFormat = 'jpeg' | 'png' | 'webp' | 'avif'
export type SizeMode = 'original' | 'percent' | 'absolute' | 'fixed'
export type AbsKind = 'long' | 'short' | 'width' | 'height' | 'mp'
export type FixedFit = 'cover' | 'contain' | 'inside'

export interface ExportSettings {
  format: ExportFormat
  /** 1..100 — JPEG · WebP · AVIF */
  quality: number
  sizeMode: SizeMode
  /** 비율 % */
  percent: number
  absKind: AbsKind
  /** 절댓값 화소(긴 변 · 짧은 변 · 가로 · 세로) */
  absPixels: number
  /** 메가픽셀 상한 */
  megapixels: number
  fixedW: number
  fixedH: number
  fit: FixedFit
  /** 여백 색 #rrggbb */
  padColor: string
  /** 원본보다 크게 */
  upscale: boolean
  /** 파일 이름 붙임말 */
  suffix: string
  keepExif: boolean
  /** 위치 정보(GPS)를 빼고 쓴다 — 촬영 정보를 넣을 때만 뜻이 있다 */
  stripGps: boolean
}

export interface FormatInfo {
  id: ExportFormat
  mime: string
  ext: string
  label: string
  lossy: boolean
}

export const FORMATS: Record<ExportFormat, FormatInfo> = {
  jpeg: { id: 'jpeg', mime: 'image/jpeg', ext: 'jpg', label: 'JPEG', lossy: true },
  png: { id: 'png', mime: 'image/png', ext: 'png', label: 'PNG', lossy: false },
  webp: { id: 'webp', mime: 'image/webp', ext: 'webp', label: 'WebP', lossy: true },
  avif: { id: 'avif', mime: 'image/avif', ext: 'avif', label: 'AVIF', lossy: true },
}

export const FORMAT_ORDER: ExportFormat[] = ['jpeg', 'png', 'webp', 'avif']

export const PERCENT_MIN = 10
export const PERCENT_MAX = 100
/** 확대를 켰을 때 비율 끝 */
export const PERCENT_MAX_UP = 400
export const QUALITY_MIN = 30
export const QUALITY_MAX = 100
/** 한 변 화소 끝(브라우저 캔버스 한계 안쪽) */
export const EDGE_MAX = 16384
export const MP_MIN = 0.1
export const MP_MAX = 100
export const SUFFIX_MAX = 40
export const NAME_MAX = 40

export const DEFAULT_SETTINGS: ExportSettings = {
  format: 'jpeg',
  quality: 90,
  sizeMode: 'original',
  percent: 50,
  absKind: 'long',
  absPixels: 1920,
  megapixels: 12,
  fixedW: 1080,
  fixedH: 1350,
  fit: 'cover',
  padColor: '#ffffff',
  upscale: false,
  suffix: '-edit',
  keepExif: true,
  stripGps: true,
}

const oneOf = <T extends string>(v: unknown, list: readonly T[], def: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : def)

const num = (v: unknown, min: number, max: number, def: number, digits = 0): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  if (!Number.isFinite(n)) return def
  const k = 10 ** digits
  return Math.min(max, Math.max(min, Math.round(n * k) / k))
}

/** 파일 이름에 못 쓰는 글자를 뺀 붙임말 */
export function cleanSuffix(v: unknown): string {
  if (typeof v !== 'string') return DEFAULT_SETTINGS.suffix
  return v.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').slice(0, SUFFIX_MAX)
}

/** 저장본 · 입력값을 지금 규격으로(모르는 값은 기본값, 숫자는 범위 안) */
export function sanitizeSettings(input: unknown, base: ExportSettings = DEFAULT_SETTINGS): ExportSettings {
  const s = input !== null && typeof input === 'object' ? (input as Record<string, unknown>) : {}
  const upscale = typeof s.upscale === 'boolean' ? s.upscale : base.upscale
  return {
    format: oneOf(s.format, FORMAT_ORDER, base.format),
    quality: num(s.quality, QUALITY_MIN, QUALITY_MAX, base.quality),
    sizeMode: oneOf(s.sizeMode, ['original', 'percent', 'absolute', 'fixed'] as const, base.sizeMode),
    percent: num(s.percent, PERCENT_MIN, upscale ? PERCENT_MAX_UP : PERCENT_MAX, Math.min(base.percent, upscale ? PERCENT_MAX_UP : PERCENT_MAX)),
    absKind: oneOf(s.absKind, ['long', 'short', 'width', 'height', 'mp'] as const, base.absKind),
    absPixels: num(s.absPixels, 1, EDGE_MAX, base.absPixels),
    megapixels: num(s.megapixels, MP_MIN, MP_MAX, base.megapixels, 1),
    fixedW: num(s.fixedW, 1, EDGE_MAX, base.fixedW),
    fixedH: num(s.fixedH, 1, EDGE_MAX, base.fixedH),
    fit: oneOf(s.fit, ['cover', 'contain', 'inside'] as const, base.fit),
    padColor: typeof s.padColor === 'string' && /^#[0-9a-f]{6}$/i.test(s.padColor) ? s.padColor.toLowerCase() : base.padColor,
    upscale,
    suffix: s.suffix === undefined ? base.suffix : cleanSuffix(s.suffix),
    keepExif: typeof s.keepExif === 'boolean' ? s.keepExif : base.keepExif,
    // 옛 저장 값에는 없다 → base(처음 값은 켬)
    stripGps: typeof s.stripGps === 'boolean' ? s.stripGps : base.stripGps,
  }
}

// ───────── 자주 쓰는 값 ─────────

export interface Favorite {
  id: string
  /** 처음 넣어 둔 것은 두 언어, 사용자가 만든 것은 글 하나 */
  name: string | LocalText
  /** 고르면 지금 설정 위에 덮는 값 */
  settings: Partial<ExportSettings>
}

const SEED = 'seed:'

/** 처음 넣어 둔 넷 — 크기 · 형식만 덮는다(붙임말 · EXIF 는 그대로) */
export const SEED_FAVORITES: Favorite[] = [
  {
    id: `${SEED}insta-portrait`,
    name: { ko: '인스타 세로 1080×1350', en: 'Instagram portrait 1080×1350' },
    settings: { format: 'jpeg', quality: 90, sizeMode: 'fixed', fixedW: 1080, fixedH: 1350, fit: 'cover' },
  },
  {
    id: `${SEED}square-1080`,
    name: { ko: '정사각 1080', en: 'Square 1080' },
    settings: { format: 'jpeg', quality: 90, sizeMode: 'fixed', fixedW: 1080, fixedH: 1080, fit: 'cover' },
  },
  {
    id: `${SEED}long-1920`,
    name: { ko: '긴 변 1920', en: 'Long edge 1920' },
    settings: { format: 'jpeg', quality: 90, sizeMode: 'absolute', absKind: 'long', absPixels: 1920 },
  },
  {
    id: `${SEED}original-95`,
    name: { ko: '원본 크기 JPEG 95', en: 'Original size JPEG 95' },
    settings: { format: 'jpeg', quality: 95, sizeMode: 'original' },
  },
]

export const isSeed = (f: Favorite): boolean => f.id.startsWith(SEED)

/** 지운 처음 목록을 앞에 되살린다(사용자가 만든 것은 그대로) */
export function restoreSeeds(list: Favorite[]): Favorite[] {
  const mine = list.filter((f) => !isSeed(f))
  return [...SEED_FAVORITES.map((f) => ({ ...f, settings: { ...f.settings } })), ...mine]
}

export const seedsMissing = (list: Favorite[]): boolean => SEED_FAVORITES.some((s) => !list.some((f) => f.id === s.id))

const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof ExportSettings)[]

/** 자주 쓰는 값을 덮은 설정 */
export function applyFavorite(cur: ExportSettings, fav: Favorite): ExportSettings {
  return sanitizeSettings({ ...cur, ...fav.settings }, cur)
}

/** 지금 설정이 그 값과 같은가(고른 표시) */
export function matchesFavorite(cur: ExportSettings, fav: Favorite): boolean {
  const next = applyFavorite(cur, fav)
  return SETTING_KEYS.every((k) => next[k] === cur[k])
}

function sanitizeFavorite(input: unknown): Favorite | null {
  if (input === null || typeof input !== 'object') return null
  const f = input as Record<string, unknown>
  if (typeof f.id !== 'string' || f.id === '') return null
  const seed = SEED_FAVORITES.find((s) => s.id === f.id)
  if (seed) return { ...seed, settings: { ...seed.settings } }
  if (typeof f.name !== 'string' || f.name.trim() === '') return null
  const src = f.settings !== null && typeof f.settings === 'object' ? (f.settings as Record<string, unknown>) : {}
  const full = sanitizeSettings(src)
  const settings: Partial<ExportSettings> = {}
  for (const k of SETTING_KEYS) if (k in src) (settings as Record<string, unknown>)[k] = full[k]
  return { id: f.id, name: f.name.trim().slice(0, NAME_MAX), settings }
}

// ───────── 저장 ─────────

export const STORE_KEY = 'hyeonsangsil.export'

export interface ExportStore {
  last: ExportSettings
  favorites: Favorite[]
}

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>

const storage = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function loadExportStore(st: Storage | null = storage()): ExportStore {
  const fresh = (): ExportStore => ({ last: { ...DEFAULT_SETTINGS }, favorites: restoreSeeds([]) })
  if (!st) return fresh()
  try {
    const raw = st.getItem(STORE_KEY)
    if (!raw) return fresh()
    const v = JSON.parse(raw) as { last?: unknown; favorites?: unknown } | null
    if (v === null || typeof v !== 'object') return fresh()
    const seen = new Set<string>()
    const favorites = Array.isArray(v.favorites)
      ? v.favorites.map(sanitizeFavorite).filter((f): f is Favorite => {
          if (!f || seen.has(f.id)) return false
          seen.add(f.id)
          return true
        })
      : restoreSeeds([])
    return { last: sanitizeSettings(v.last), favorites }
  } catch {
    return fresh()
  }
}

export function saveExportStore(patch: Partial<ExportStore>, st: Storage | null = storage()): boolean {
  if (!st) return false
  try {
    st.setItem(STORE_KEY, JSON.stringify({ ...loadExportStore(st), ...patch }))
    return true
  } catch {
    // 못 써도 내보내기는 된다
    return false
  }
}

export function makeFavorite(name: string, settings: ExportSettings, id: string): Favorite | null {
  const clean = name.trim().slice(0, NAME_MAX)
  if (!clean) return null
  return { id, name: clean, settings: { ...settings } }
}
