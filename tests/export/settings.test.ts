import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SETTINGS,
  SEED_FAVORITES,
  STORE_KEY,
  applyFavorite,
  isSeed,
  loadExportStore,
  makeFavorite,
  matchesFavorite,
  restoreSeeds,
  sanitizeSettings,
  saveExportStore,
  seedsMissing,
} from '../../src/export/settings'

function memory(init: Record<string, string> = {}) {
  const data = new Map(Object.entries(init))
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data }
}

describe('내보내기 설정', () => {
  it('이상한 값은 기본값 · 범위 안으로', () => {
    const s = sanitizeSettings({ format: 'gif', quality: 500, sizeMode: 'x', percent: -3, absPixels: 1e9, megapixels: 'abc', fixedW: 0, padColor: 'red', suffix: 'a/b', keepExif: 'yes' })
    expect(s.format).toBe('jpeg')
    expect(s.quality).toBe(100)
    expect(s.sizeMode).toBe('original')
    expect(s.percent).toBe(10)
    expect(s.absPixels).toBe(16384)
    expect(s.megapixels).toBe(DEFAULT_SETTINGS.megapixels)
    expect(s.fixedW).toBe(1)
    expect(s.padColor).toBe('#ffffff')
    expect(s.suffix).toBe('ab')
    expect(s.keepExif).toBe(true)
  })

  it('위치 정보 빼기: 처음 값은 켬, 옛 저장 값에 없으면 켬', () => {
    expect(DEFAULT_SETTINGS.stripGps).toBe(true)
    expect(sanitizeSettings({}).stripGps).toBe(true)
    expect(sanitizeSettings({ stripGps: 'no' }).stripGps).toBe(true)
    expect(sanitizeSettings({ stripGps: false }).stripGps).toBe(false)
    // 2차까지의 저장본(칸이 없다)
    const old = { format: 'webp', quality: 72, sizeMode: 'fixed', percent: 50, absKind: 'long', absPixels: 1920, megapixels: 12, fixedW: 1920, fixedH: 1080, fit: 'contain', padColor: '#101010', upscale: false, suffix: '-web', keepExif: false }
    const oldFav = { id: 'u:old', name: '옛 값', settings: { ...old } }
    const st = loadExportStore(memory({ [STORE_KEY]: JSON.stringify({ last: old, favorites: [oldFav] }) }))
    expect(st.last).toEqual({ ...old, stripGps: true })
    // 옛 자주 쓰는 값은 그 칸을 덮지 않는다
    expect('stripGps' in st.favorites[0].settings).toBe(false)
    expect(applyFavorite({ ...DEFAULT_SETTINGS, stripGps: false }, st.favorites[0]).stripGps).toBe(false)
    expect(matchesFavorite(applyFavorite(DEFAULT_SETTINGS, st.favorites[0]), st.favorites[0])).toBe(true)
  })

  it('위치 정보 빼기: 이전 값 · 자주 쓰는 값에 들어간다', () => {
    const mem = memory()
    const last = { ...DEFAULT_SETTINGS, stripGps: false }
    saveExportStore({ last }, mem)
    expect(loadExportStore(mem).last.stripGps).toBe(false)
    const fav = makeFavorite('위치 남김', last, 'u:gps')!
    expect(fav.settings.stripGps).toBe(false)
    saveExportStore({ favorites: [fav] }, mem)
    const back = loadExportStore(mem).favorites[0]
    expect(back.settings.stripGps).toBe(false)
    expect(applyFavorite(DEFAULT_SETTINGS, back).stripGps).toBe(false)
    expect(matchesFavorite(DEFAULT_SETTINGS, back)).toBe(false)
  })

  it('비율은 확대를 켜야 100 을 넘는다', () => {
    expect(sanitizeSettings({ percent: 250 }).percent).toBe(100)
    expect(sanitizeSettings({ percent: 250, upscale: true }).percent).toBe(250)
  })

  it('처음에는 넷이 들어 있다', () => {
    const st = loadExportStore(memory())
    expect(st.last).toEqual(DEFAULT_SETTINGS)
    expect(st.favorites.map((f) => f.id)).toEqual(SEED_FAVORITES.map((f) => f.id))
    expect(st.favorites).toHaveLength(4)
  })

  it('이전 값을 기억한다', () => {
    const mem = memory()
    const last = { ...DEFAULT_SETTINGS, format: 'webp' as const, quality: 72, sizeMode: 'fixed' as const, fixedW: 1920, fixedH: 1080, fit: 'contain' as const, padColor: '#101010', suffix: '-web', keepExif: false }
    expect(saveExportStore({ last }, mem)).toBe(true)
    expect(loadExportStore(mem).last).toEqual(last)
    expect(loadExportStore(mem).favorites).toHaveLength(4)
  })

  it('자주 쓰는 값: 저장 · 지우기 · 처음 목록 되살리기', () => {
    const mem = memory()
    let { favorites } = loadExportStore(mem)
    const mine = makeFavorite('  블로그 1600 WebP  ', { ...DEFAULT_SETTINGS, format: 'webp', sizeMode: 'absolute', absKind: 'long', absPixels: 1600 }, 'u1')
    expect(mine?.name).toBe('블로그 1600 WebP')
    expect(makeFavorite('   ', DEFAULT_SETTINGS, 'u2')).toBeNull()
    favorites = [...favorites, mine!]
    saveExportStore({ favorites }, mem)
    expect(loadExportStore(mem).favorites).toHaveLength(5)

    // 처음 넣어 둔 것도 지울 수 있다
    favorites = favorites.filter((f) => f.id !== SEED_FAVORITES[0].id && f.id !== SEED_FAVORITES[3].id)
    saveExportStore({ favorites }, mem)
    const after = loadExportStore(mem).favorites
    expect(after.map((f) => f.id)).toEqual([SEED_FAVORITES[1].id, SEED_FAVORITES[2].id, 'u1'])
    expect(seedsMissing(after)).toBe(true)

    // 전부 지워도 빈 목록으로 남는다
    saveExportStore({ favorites: [] }, mem)
    expect(loadExportStore(mem).favorites).toEqual([])

    const back = restoreSeeds(after)
    expect(back.map((f) => f.id)).toEqual([...SEED_FAVORITES.map((f) => f.id), 'u1'])
    expect(seedsMissing(back)).toBe(false)
    expect(back.filter(isSeed)).toHaveLength(4)
  })

  it('처음 넷의 내용', () => {
    const by = (id: string) => applyFavorite({ ...DEFAULT_SETTINGS, suffix: '-x', keepExif: false }, SEED_FAVORITES.find((f) => f.id === id)!)
    expect(by('seed:insta-portrait')).toMatchObject({ format: 'jpeg', sizeMode: 'fixed', fixedW: 1080, fixedH: 1350, fit: 'cover', suffix: '-x', keepExif: false })
    expect(by('seed:square-1080')).toMatchObject({ sizeMode: 'fixed', fixedW: 1080, fixedH: 1080 })
    expect(by('seed:long-1920')).toMatchObject({ sizeMode: 'absolute', absKind: 'long', absPixels: 1920 })
    expect(by('seed:original-95')).toMatchObject({ format: 'jpeg', quality: 95, sizeMode: 'original' })
  })

  it('고른 표시는 덮는 값만 본다', () => {
    const fav = SEED_FAVORITES[2]
    const cur = applyFavorite({ ...DEFAULT_SETTINGS, suffix: '-other' }, fav)
    expect(matchesFavorite(cur, fav)).toBe(true)
    expect(matchesFavorite({ ...cur, absPixels: 1600 }, fav)).toBe(false)
    expect(matchesFavorite({ ...cur, fixedW: 999 }, fav)).toBe(true)
  })

  it('깨진 저장본은 처음 상태로', () => {
    expect(loadExportStore(memory({ [STORE_KEY]: '{not json' })).favorites).toHaveLength(4)
    expect(loadExportStore(memory({ [STORE_KEY]: '[1,2]' })).last).toEqual(DEFAULT_SETTINGS)
    const odd = loadExportStore(memory({ [STORE_KEY]: JSON.stringify({ last: { quality: 'x' }, favorites: [{ id: 'a' }, { id: 'b', name: 'ok', settings: { quality: 999, nope: 1 } }, null, { id: 'b', name: 'dup', settings: {} }] }) }))
    expect(odd.last.quality).toBe(DEFAULT_SETTINGS.quality)
    expect(odd.favorites).toEqual([{ id: 'b', name: 'ok', settings: { quality: 100 } }])
  })

  it('저장할 곳이 없어도 동작한다', () => {
    expect(loadExportStore(null).favorites).toHaveLength(4)
    expect(saveExportStore({ last: DEFAULT_SETTINGS }, null)).toBe(false)
    const full = { getItem: () => null, setItem: () => { throw new Error('quota') } }
    expect(saveExportStore({ last: DEFAULT_SETTINGS }, full)).toBe(false)
  })
})
