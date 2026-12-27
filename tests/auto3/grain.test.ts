// 그레인: 색 알갱이 값 · 알갱이 칸 크기 · 필터와 합치기 · 옛 저장본
import { describe, expect, it } from 'vitest'
import { defaultParams } from '../../src/core/defaults'
import { sanitizeParams } from '../../src/core/params'
import type { EditParams, ResolvedParams } from '../../src/core/types'
import { fragmentSource, V_FX } from '../../src/engine/glsl/main'
import { frameUniforms, type Frame, type SourceInfo } from '../../src/engine/uniforms'
import { LOOKS, resolveParams } from '../../src/looks'

const src: SourceInfo = { width: 6000, height: 4000, texW: 6000, texH: 4000, whiteLevel: 1, baseExposure: 0, srcScale: 1, guideAScale: 1, guideAW: 1500, guideAH: 1000, air: [1, 1, 1] }
const frame = (outW: number, outH: number, scale: number): Frame => ({ targetW: outW, targetH: outH, originX: 0, originY: 0, outW, outH, scale, flipY: false, premul: false, outMode: 0 })
const resolved = (edit: (p: EditParams) => void = () => {}): ResolvedParams => {
  const p = defaultParams()
  edit(p)
  return resolveParams(p, { linearSource: false })
}
const cell = (p: ResolvedParams, f: Frame): number => (frameUniforms(p, src, f).uGrain as number[])[1]

describe('그레인', () => {
  it('색 알갱이: 기본은 흑백, 켜면 1, 흑백 사진에서는 0', () => {
    expect(defaultParams().effects.grainColor).toBe(false)
    expect(frameUniforms(resolved(), src, frame(6000, 4000, 1)).uGrainColor).toBe(0)
    expect(frameUniforms(resolved((p) => { p.effects.grainColor = true }), src, frame(6000, 4000, 1)).uGrainColor).toBe(1)
    expect(frameUniforms(resolved((p) => { p.effects.grainColor = true; p.mono.on = true }), src, frame(6000, 4000, 1)).uGrainColor).toBe(0)
    // 흑백 필터를 반만 걸면 색 알갱이도 반
    const mono = LOOKS.find((l) => l.patch.mono?.on)!
    const half = frameUniforms(resolved((p) => { p.effects.grainColor = true; p.look = { id: mono.id, strength: 50 } }), src, frame(6000, 4000, 1)).uGrainColor
    expect(half).toBeCloseTo(0.5, 5)
  })

  it('셰이더: 효과 변형에만 색 알갱이 값이 있다', () => {
    expect(fragmentSource(V_FX)).toContain('uniform float uGrainColor')
    expect(fragmentSource(0)).not.toContain('uGrainColor')
  })

  it('알갱이 칸은 원본 화소 기준: 확대율에 비례하고 자르기와 무관하다', () => {
    const full = resolved()
    const at100 = cell(full, frame(6000, 4000, 1))
    expect(cell(full, frame(1500, 1000, 0.25)) / at100).toBeCloseTo(0.25, 6)
    expect(cell(full, frame(12000, 8000, 2)) / at100).toBeCloseTo(2, 6)
    const cropped = resolved((p) => { p.geometry.crop = { x: 0.3, y: 0.3, w: 0.4, h: 0.4 } })
    expect(cell(cropped, frame(2400, 1600, 1))).toBeCloseTo(at100, 6)
    // 세로로 돌려도 긴 변 기준
    const turned = resolved((p) => { p.geometry.rotate90 = 1 })
    expect(cell(turned, frame(4000, 6000, 1))).toBeCloseTo(at100, 6)
    // 크기를 키우면 칸이 커진다
    expect(cell(resolved((p) => { p.effects.grainSize = 80 }), frame(6000, 4000, 1))).toBeGreaterThan(at100 * 2)
  })

  it('필터의 그레인 위에 사용자 값을 더한다(범위 안에서). 색 알갱이는 사용자 값 그대로', () => {
    const look = LOOKS.find((l) => (l.patch.effects?.grain ?? 0) >= 20)!
    const own = look.patch.effects!.grain!
    const only = resolved((p) => { p.look = { id: look.id, strength: 100 } })
    expect(only.effects.grain).toBe(own)
    expect(only.effects.grainColor).toBe(false)
    const both = resolved((p) => { p.look = { id: look.id, strength: 100 }; p.effects.grain = 15; p.effects.grainColor = true })
    expect(both.effects.grain).toBe(own + 15)
    expect(both.effects.grainColor).toBe(true)
    // 크기 · 거칠기는 필터가 정한 그대로(사용자가 안 건드렸으면)
    expect(both.effects.grainSize).toBe(only.effects.grainSize)
    expect(resolved((p) => { p.look = { id: look.id, strength: 50 }; p.effects.grain = 15 }).effects.grain).toBeCloseTo(own / 2 + 15, 6)
    expect(resolved((p) => { p.look = { id: look.id, strength: 150 }; p.effects.grain = 100 }).effects.grain).toBe(100)
  })

  it('옛 저장본(색 알갱이 없음 · 엉뚱한 값)은 흑백 알갱이로 읽는다', () => {
    const old = JSON.parse(JSON.stringify(defaultParams())) as { effects: Record<string, unknown> }
    delete old.effects.grainColor
    old.effects.grain = 30
    const a = sanitizeParams(old)
    expect(a.effects.grainColor).toBe(false)
    expect(a.effects.grain).toBe(30)
    old.effects.grainColor = 'yes'
    expect(sanitizeParams(old).effects.grainColor).toBe(false)
    old.effects.grainColor = true
    expect(sanitizeParams(old).effects.grainColor).toBe(true)
  })
})
