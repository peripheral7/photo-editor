import { describe, expect, it } from 'vitest'
import { defaultParams } from '../../src/core/defaults'
import { SettingsFileError, editFile, parseSettingsFile, presetFile, toJson, uniquePresetName } from '../../src/export/sidecar'

const edited = () => {
  const p = defaultParams()
  p.light.exposure = 0.7
  p.hsl.sat[3] = -25
  p.look = { id: 'film-soft', strength: 80 }
  p.geometry.rotate90 = 1
  return p
}

const code = (fn: () => unknown): string => {
  try {
    fn()
  } catch (err) {
    return err instanceof SettingsFileError ? err.code : 'other'
  }
  return 'none'
}

describe('편집값 파일', () => {
  it('저장 → 불러오기 왕복', () => {
    const params = edited()
    const text = toJson(editFile({ name: 'DSC_1.NEF', params, disabled: ['effects.grain'] }, new Date('2026-01-02T03:04:05Z')))
    const back = parseSettingsFile(text)
    expect(back.kind).toBe('edit')
    if (back.kind !== 'edit') return
    expect(back.file).toBe('DSC_1.NEF')
    expect(back.params).toEqual(params)
    expect(back.disabled).toEqual(['effects.grain'])
    expect(JSON.parse(text)).toMatchObject({ app: 'hyeonsangsil', kind: 'edit', v: 1, savedAt: '2026-01-02T03:04:05.000Z' })
  })

  it('원본을 건드리지 않는다', () => {
    const params = edited()
    const f = editFile({ name: 'a.jpg', params, disabled: [] })
    f.params.light.exposure = 3
    expect(params.light.exposure).toBe(0.7)
  })

  it('모르는 키는 버리고 빠진 키는 기본값', () => {
    const back = parseSettingsFile(JSON.stringify({ app: 'hyeonsangsil', kind: 'edit', v: 1, params: { light: { exposure: 1.5, nope: 9 }, zzz: 1 }, disabled: ['light', 'no.such.path', 7, 'light'] }))
    if (back.kind !== 'edit') throw new Error('kind')
    expect(back.params.light.exposure).toBe(1.5)
    expect(back.params.light.contrast).toBe(0)
    expect((back.params as unknown as Record<string, unknown>).zzz).toBeUndefined()
    expect(back.disabled).toEqual(['light'])
  })

  it('편집값만 든 맨 JSON 도 받는다', () => {
    const back = parseSettingsFile(JSON.stringify(edited()))
    expect(back.kind).toBe('edit')
    if (back.kind === 'edit') expect(back.params.light.exposure).toBe(0.7)
  })

  it('못 읽는 파일은 까닭을 알려 준다', () => {
    expect(code(() => parseSettingsFile('not json'))).toBe('notJson')
    expect(code(() => parseSettingsFile('[1,2]'))).toBe('unknown')
    expect(code(() => parseSettingsFile('{"a":1}'))).toBe('unknown')
    expect(code(() => parseSettingsFile(JSON.stringify({ app: 'other', kind: 'edit', params: edited() })))).toBe('unknown')
    expect(code(() => parseSettingsFile(JSON.stringify({ app: 'hyeonsangsil', kind: 'edit', v: 2, params: edited() })))).toBe('newer')
    expect(code(() => parseSettingsFile(JSON.stringify({ app: 'hyeonsangsil', kind: 'edit', v: 1, params: 5 })))).toBe('unknown')
    expect(code(() => parseSettingsFile(JSON.stringify({ app: 'hyeonsangsil', kind: 'presets', v: 1, presets: [] })))).toBe('empty')
    expect(code(() => parseSettingsFile(JSON.stringify({ app: 'hyeonsangsil', kind: 'what', v: 1 })))).toBe('unknown')
  })
})

describe('프리셋 파일', () => {
  it('저장 → 불러오기 왕복', () => {
    const list = [
      { name: '따뜻한 필름', params: edited(), scope: { geometry: false, masks: false }, createdAt: 10 },
      { name: '세로 자르기', params: defaultParams(), scope: { geometry: true, masks: true }, createdAt: 20 },
    ]
    const back = parseSettingsFile(toJson(presetFile(list)))
    expect(back.kind).toBe('presets')
    if (back.kind !== 'presets') return
    expect(back.presets).toEqual(list)
  })

  it('깨진 칸은 건너뛰고 이름이 없으면 파일 이름', () => {
    const text = JSON.stringify({ app: 'hyeonsangsil', kind: 'presets', v: 1, presets: [{ name: '', params: edited() }, null, { name: 'x' }, { name: 'ok', params: edited(), scope: { geometry: 'yes' } }] })
    const back = parseSettingsFile(text, '내 묶음.json')
    if (back.kind !== 'presets') throw new Error('kind')
    expect(back.presets.map((p) => p.name)).toEqual(['내 묶음 1', 'ok'])
    expect(back.presets[1].scope).toEqual({ geometry: false, masks: false })
  })

  it('겹치는 이름에는 번호', () => {
    expect(uniquePresetName('필름', ['다른 것'])).toBe('필름')
    expect(uniquePresetName('필름', ['필름'])).toBe('필름 2')
    expect(uniquePresetName('Film', ['film', 'FILM 2'])).toBe('Film 3')
    expect(uniquePresetName('가'.repeat(40), ['가'.repeat(40)]).length).toBeLessThanOrEqual(40)
  })
})
