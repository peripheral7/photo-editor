// 스토어 · 보기 수학 시험(브라우저 없이). 화면 동작은 interact.cjs 가 본다
import { beforeEach, describe, expect, it } from 'vitest'
import { defaultParams } from '../../src/core/defaults'
import { paramsEqual } from '../../src/core/params'
import type { Geometry } from '../../src/core/types'
import { editor, effectiveParams, mergeSettings, sliderSpec, useEditor } from '../../src/state'
import { clampCenter, fitScale, toTransform, zoomAt } from '../../src/state/view'
import { makeViewMap } from '../../src/ui/viewMath'

const file = (name: string): File => new File([new Uint8Array([1, 2, 3])], name, { type: 'image/jpeg', lastModified: 1 })

async function openTwo(): Promise<void> {
  for (const d of [...editor().docs]) editor().closeDoc(d.id)
  await editor().openFiles([file('a.jpg'), file('b.jpg')])
}

describe('보기 수학', () => {
  const box = { width: 800, height: 600, dpr: 2 }
  const out = { width: 6000, height: 4000 }

  it('맞춤 배율은 여백을 뺀 창에 들어간다', () => {
    const s = fitScale(box, out, 20)
    expect(s).toBeCloseTo(Math.min((1600 - 80) / 6000, (1200 - 80) / 4000), 9)
  })

  it('작은 그림은 CSS 1화소 = 그림 1화소까지만 키운다', () => {
    expect(fitScale(box, { width: 100, height: 80 }, 20)).toBe(2)
  })

  it('확대해도 닻 아래 점이 그대로다', () => {
    const vt = toTransform({ fit: true, scale: 1, cx: 0.5, cy: 0.5 }, box, out, 20)
    const anchor = { x: 250, y: 180 }
    const uv = (v: { cx: number; cy: number; scale: number }) => ({
      x: v.cx + (anchor.x * box.dpr - vt.width / 2) / (out.width * v.scale),
      y: v.cy + (anchor.y * box.dpr - vt.height / 2) / (out.height * v.scale),
    })
    const next = zoomAt(vt, box, out, 20, 1, anchor)
    expect(next.fit).toBe(false)
    expect(uv(next).x).toBeCloseTo(uv(vt).x, 9)
    expect(uv(next).y).toBeCloseTo(uv(vt).y, 9)
  })

  it('맞춤보다 작게 줄이면 맞춤으로 돌아간다', () => {
    const vt = toTransform({ fit: false, scale: 1, cx: 0.3, cy: 0.3 }, box, out, 20)
    expect(zoomAt(vt, box, out, 20, 0.01).fit).toBe(true)
  })

  it('그림이 창보다 크면 가장자리 밖으로 끌려가지 않는다', () => {
    expect(clampCenter(0, 1600, 6000, 1)).toBeCloseTo(800 / 6000, 9)
    expect(clampCenter(1, 1600, 6000, 1)).toBeCloseTo(1 - 800 / 6000, 9)
    expect(clampCenter(0.2, 1600, 1000, 1)).toBe(0.5)
  })

  it('좌표 변환은 오가도 같은 점이다(돌리기 · 기울임 · 자르기)', () => {
    const geometry: Geometry = { rotate90: 1, flipH: true, flipV: false, straighten: 7, vertical: 0, horizontal: 0, crop: { x: 0.2, y: 0.15, w: 0.5, h: 0.6 }, aspect: null }
    const source = { width: 6000, height: 4000 }
    const outSize = { width: 2000, height: 3600 }
    const view = toTransform({ fit: false, scale: 0.7, cx: 0.4, cy: 0.6 }, box, outSize, 20)
    const map = makeViewMap(box, view, geometry, source, outSize)
    const p = { x: 123.4, y: 345.6 }
    for (const [to, from] of [
      [map.screenToUv, map.uvToScreen],
      [map.screenToTilted, map.tiltedToScreen],
      [map.screenToOriented, map.orientedToScreen],
    ] as const) {
      const back = from(to(p))
      expect(back.x).toBeCloseTo(p.x, 6)
      expect(back.y).toBeCloseTo(p.y, 6)
    }
    // 결과 그림 한가운데 = 보기 중심
    const c = map.uvToScreen({ x: view.cx, y: view.cy })
    expect(c.x).toBeCloseTo(box.width / 2, 6)
    expect(c.y).toBeCloseTo(box.height / 2, 6)
    expect(map.oriented).toEqual({ width: 4000, height: 6000 })
  })
})

describe('슬라이더 범위 찾기', () => {
  it('경로별 범위', () => {
    expect(sliderSpec('light.exposure')).toMatchObject({ min: -5, max: 5, step: 0.01 })
    expect(sliderSpec('hsl.sat.3')).toMatchObject({ min: -100, max: 100 })
    expect(sliderSpec('mono.mix.7')).toMatchObject({ min: -100, max: 100 })
    expect(sliderSpec('masks.0.adj.exposure')).toMatchObject({ min: -4, max: 4 })
    expect(sliderSpec('masks.2.adj.clarity')).toMatchObject({ min: -100, max: 100 })
    expect(sliderSpec('masks.1.feather')).toMatchObject({ min: 0, max: 100, def: 50 })
  })
})

describe('편집 · 기록', () => {
  beforeEach(openTwo)

  it('처음 연 문서가 지금 문서, 탭은 자동', () => {
    const s = editor()
    expect(s.docs.map((d) => d.name)).toEqual(['a.jpg', 'b.jpg'])
    expect(s.current()?.name).toBe('a.jpg')
    expect(s.tab).toBe('auto')
  })

  it('끄는 중에는 기록이 없고 commit 이 한 칸을 남긴다', () => {
    const s = editor()
    s.setValue('light.exposure', 0.3)
    s.setValue('light.exposure', 0.6)
    expect(s.current()?.history.length).toBe(1)
    expect(s.current()?.dirty).toBe(true)
    expect(s.commit('노출')).toBe(true)
    expect(s.commit('노출')).toBe(false)
    const d = editor().current()
    expect(d?.history.length).toBe(2)
    expect(d?.history[1].label).toEqual({ ko: '노출', en: '노출' })
  })

  it('실행 취소 · 다시 · 가지치기', () => {
    const s = editor()
    s.setValue('light.exposure', 1, { commit: true })
    s.setValue('light.contrast', 20, { commit: true })
    s.undo()
    expect(editor().current()?.params.light.contrast).toBe(0)
    expect(editor().canRedo()).toBe(true)
    s.redo()
    expect(editor().current()?.params.light.contrast).toBe(20)
    s.undo()
    s.setValue('light.shadows', 10, { commit: true })
    expect(editor().canRedo()).toBe(false)
    expect(editor().current()?.history.length).toBe(3)
  })

  it('끄는 중에 실행 취소하면 그 값까지 기록하고 한 칸 물린다', () => {
    const s = editor()
    s.setValue('light.exposure', 1, { commit: true })
    s.setValue('light.exposure', 2)
    s.undo()
    expect(editor().current()?.params.light.exposure).toBe(1)
    s.redo()
    expect(editor().current()?.params.light.exposure).toBe(2)
  })

  it('구역 처음으로 · 바뀜 · 끄기', () => {
    const s = editor()
    s.setValue('effects.grain', 40, { commit: true })
    s.setValue('effects.vignette', -30, { commit: true })
    expect(s.isChanged(['effects.grain', 'effects.grainSize'])).toBe(true)
    expect(s.isChanged(['light'])).toBe(false)
    s.setEnabled(['effects'], false)
    expect(editor().isEnabled(['effects'])).toBe(false)
    expect(editor().current()?.params.effects.grain).toBe(40)
    expect(editor().exportParams().effects.grain).toBe(0)
    expect(effectiveParams(editor().current()!).effects.vignette).toBe(0)
    s.setEnabled(['effects'], true)
    s.resetPaths(['effects.grain', 'effects.grainSize', 'effects.grainRough'])
    expect(editor().current()?.params.effects.grain).toBe(0)
    expect(editor().current()?.params.effects.vignette).toBe(-30)
    s.resetAll()
    expect(paramsEqual(editor().current()!.params, defaultParams())).toBe(true)
  })

  it('자르기 도구에서는 화면용 기하가 그림 전체, 내보낼 값은 진짜 틀', () => {
    const s = editor()
    const id = s.currentId!
    useEditor.setState((st) => ({ docs: st.docs.map((d) => (d.id === id ? { ...d, width: 6000, height: 4000 } : d)) }))
    s.setValue('geometry.crop', { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, { commit: true })
    expect(editor().outSize()).toEqual({ width: 3000, height: 2000 })
    s.setTab('crop')
    expect(editor().tool).toBe('crop')
    expect(editor().displayGeometry().crop).toEqual({ x: 0, y: 0, w: 1, h: 1 })
    expect(editor().outSize()).toEqual({ width: 6000, height: 4000 })
    expect(editor().exportParams().geometry.crop.w).toBe(0.5)
    expect(editor().renderParams().geometry.crop.w).toBe(1)
    s.setTool('none')
    expect(editor().tab).toBe('auto')
    expect(editor().displayGeometry().crop.w).toBe(0.5)
  })

  it('돌리기는 틀 · 부분 보정을 같이 돌린다', () => {
    const s = editor()
    s.setValue('geometry.crop', { x: 0.1, y: 0.2, w: 0.5, h: 0.4 }, { commit: true })
    const id = s.addMask('radial')
    expect(id).not.toBeNull()
    s.updateMask(id!, { x0: 0.25, y0: 0.5, adj: { exposure: 1 } }, { commit: true })
    s.rotate90(1)
    const p = editor().current()!.params
    expect(p.geometry.rotate90).toBe(1)
    expect(p.geometry.crop.w).toBeCloseTo(0.4, 9)
    expect(p.masks[0].x0).toBeCloseTo(0.5, 9)
    expect(p.masks[0].y0).toBeCloseTo(0.25, 9)
    expect(p.masks[0].adj.exposure).toBe(1)
  })

  it('부분 보정은 넷까지', () => {
    const s = editor()
    for (let i = 0; i < 4; i++) expect(s.addMask('linear')).not.toBeNull()
    expect(s.addMask('linear')).toBeNull()
    const first = editor().current()!.params.masks[0].id
    s.removeMask(first)
    expect(editor().current()!.params.masks.length).toBe(3)
  })

  it('설정 붙여넣기 · 맞추기는 기하 · 부분 보정을 빼고 넣는다', () => {
    const s = editor()
    const [a, b] = s.docs.map((d) => d.id)
    s.setValue('light.exposure', 0.8, { commit: true })
    s.setValue('geometry.straighten', 5, { commit: true })
    s.addMask('linear')
    s.copySettings()
    s.syncTo([b])
    const other = editor().docs.find((d) => d.id === b)!
    expect(other.params.light.exposure).toBe(0.8)
    expect(other.params.geometry.straighten).toBe(0)
    expect(other.params.masks.length).toBe(0)
    expect(other.history.length).toBe(2)
    const withAll = mergeSettings(other.params, editor().docs.find((d) => d.id === a)!.params, { geometry: true, masks: true })
    expect(withAll.geometry.straighten).toBe(5)
    expect(withAll.masks.length).toBe(1)
  })

  it('프리셋 저장 · 넣기 · 지우기', () => {
    const s = editor()
    s.setValue('presence.vibrance', 25, { commit: true })
    const preset = s.savePreset('  생생  ')
    expect(preset?.name).toBe('생생')
    s.resetAll()
    s.applyPreset(preset!.id)
    expect(editor().current()?.params.presence.vibrance).toBe(25)
    s.deletePreset(preset!.id)
    expect(editor().presets.find((p) => p.id === preset!.id)).toBeUndefined()
  })

  it('필터 고르기와 엔진에 줄 값', () => {
    const s = editor()
    s.setLook('basic-clear', 80)
    expect(editor().current()?.params.look).toEqual({ id: 'basic-clear', strength: 80 })
    const r = editor().resolved()
    expect(r.base).toBe('none')
    expect(Array.isArray(r.curves)).toBe(true)
    expect(r.lutStrength).toBe(0)
  })

  it('지운 LUT 는 없는 것으로 그린다', () => {
    const s = editor()
    s.addLut({ id: 'lut-x', name: 'x', size: 2, data: new Float32Array(24) })
    s.setValue('lut.id', 'lut-x', { commit: true })
    expect(editor().exportParams().lut.id).toBe('lut-x')
    s.removeLut('lut-x')
    expect(editor().exportParams().lut.id).toBeNull()
  })
})
