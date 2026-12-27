// 자동조정 계산 — 컨셉 표(concepts.ts)와 분석값으로 편집값을 푼다. 밝기는 예측 모델(model.ts)로 다시 재며 목표에 맞춘다.
import { clamp, lerp, solveWb, wbGains } from '../core/color'
import { defaultParams, identityCurveSet, SLIDERS } from '../core/defaults'
import { HUE_BANDS } from '../core/types'
import type { AutoOptions, CurvePoint, EditParams, GradeWheel, ImageMeta, ImageStats, TonePart, TonePatch } from '../core/types'
import { analyzeImage, isStats } from './analyze'
import type { Chroma, Stats } from './analyze'
import { ANALYZE, COLOR, SCENE, STRENGTH, SUGGEST, TONE, WB } from './constants'
import { DEFAULT_CONCEPT, getSpec } from './concepts'
import type { BandMap, ConceptSpec } from './concepts'
import { bisect, ramp, Sim, ZERO_SIM } from './model'
import type { SimParams } from './model'

/** 자동조정이 내놓는 구역(항상 전부 채워서 낸다 — 컨셉을 바꿔도 앞 컨셉의 값이 남지 않게) */
export const AUTO_SECTIONS = ['wb', 'light', 'presence', 'curve', 'hsl', 'grading', 'mono', 'detail', 'effects'] as const

const defaultTone = (): TonePart => {
  const d = defaultParams()
  return { wb: d.wb, light: d.light, presence: d.presence, curve: d.curve, hsl: d.hsl, grading: d.grading, mono: d.mono, detail: d.detail, effects: d.effects }
}

const bands = (m: BandMap | undefined): number[] => HUE_BANDS.map((b) => m?.[b] ?? 0)

// 양수로 더하는 값은 여유만큼, 음수는 그대로
const roomed = (v: number, room: number): number => (v > 0 ? v * (TONE.ROOM_FLOOR + (1 - TONE.ROOM_FLOOR) * clamp(room, 0, 1)) : v)
const roomedNeg = (v: number, room: number): number => (v < 0 ? v * (TONE.ROOM_FLOOR + (1 - TONE.ROOM_FLOOR) * clamp(room, 0, 1)) : v)

const sims = new WeakMap<Stats, Sim>()
const simFor = (st: Stats): Sim => {
  let s = sims.get(st)
  if (!s) {
    s = new Sim({ samples: st.samples, count: st.sampleCount, linear: st.linearSource, white: st.whiteLevel, airlight: st.airlight })
    sims.set(st, s)
  }
  return s
}

// ───────── 화이트밸런스 ─────────

interface WbPlan {
  temp: number
  tint: number
  /** 고친 몫 0..1 */
  frac: number
}

const wbSolved = new WeakMap<Stats, Map<string, { temp: number; tint: number }>>()

// 치우침의 일부만 고치는 값 — 색 좌표(로그 배율)에서 줄여야 양이 고르게 줄어든다
function partialWb(st: Stats, cast: Chroma, frac: number): { temp: number; tint: number } {
  if (frac <= 0) return { temp: 0, tint: 0 }
  const key = `${cast[0].toFixed(3)}|${cast[1].toFixed(3)}|${frac.toFixed(2)}`
  let m = wbSolved.get(st)
  if (!m) wbSolved.set(st, (m = new Map()))
  let v = m.get(key)
  if (!v) m.set(key, (v = solveWb([Math.exp(cast[0] * frac), 1, Math.exp(cast[1] * frac)])))
  return v
}

function planWb(st: Stats, spec: ConceptSpec): WbPlan {
  const e = st.wb
  let cast = e.cast
  let conf = e.confidence
  let warm = e.warm
  if (spec.wb.from === 'bright' && st.paper >= TONE.ANCHOR_MIN) {
    // 밝은 곳(종이 · 배경)을 무채색으로
    const mag = Math.hypot(e.bright[0], e.bright[1])
    cast = e.bright
    conf = st.paper * ramp([WB.DEADBAND, WB.DEADBAND * 2], mag) * (1 - ramp([WB.MAX_CAST * WB.BRIGHT_CAST_SOFT, WB.MAX_CAST], mag))
    warm = false
  }
  const keep = warm ? lerp(WB.WARM_KEEP, WB.WARM_KEEP_NIGHT, st.scores.night) : 1
  const frac = clamp(conf * keep * WB.CORRECT_MAX * spec.wb.correct, 0, 1)
  const fix = partialWb(st, cast, frac)
  // 이미 따뜻한 사진에는 따뜻함을 덜 더한다
  const warmthAfter = e.warmth - ((cast[0] - cast[1]) / Math.SQRT2) * frac
  const addTemp = spec.wb.temp > 0 ? spec.wb.temp * (1 - ramp(COLOR.WARM_ROOM, warmthAfter)) : spec.wb.temp
  return { temp: fix.temp + addTemp, tint: fix.tint + spec.wb.tint, frac }
}

// ───────── 밝기 ─────────

function solveLight(st: Stats, spec: ConceptSpec, sim: Sim, gains: readonly number[], dehaze: number): EditParams['light'] {
  const T = TONE
  const sc = st.scores
  const tone = spec.tone
  const skinF = ramp(COLOR.SKIN_AREA, st.skin) * spec.skinProtect
  // 어두운 장면(저녁 · 실내)은 올림에 상한
  const dusk = sc.dusk * tone.dusk

  // 지금 모습
  sim.setGains([1, 1, 1])
  sim.run(ZERO_SIM)
  const cur = sim.mid()
  const top = sim.pct(0.99)
  const floor = sim.pct(0.01)

  // 목표 중간 밝기 — 장면의 밝기 성격은 지킨다
  let ideal: number = T.TARGET_MID
  ideal = lerp(ideal, Math.min(ideal, Math.max(cur, T.LOWKEY_TARGET)), sc.lowKey * (1 - sc.night))
  ideal = lerp(ideal, Math.max(cur, T.NIGHT_FLOOR), sc.night)
  ideal = lerp(ideal, Math.max(ideal, Math.min(cur, T.HIGHKEY_CEIL)), sc.highKey)
  if (cur > ideal) ideal = lerp(ideal, cur, T.HAZE_KEEP * sc.haze)
  // 피부가 넓으면 얼굴 밝기를 따른다
  if (st.skin > 0) ideal = lerp(ideal, clamp(cur + T.SKIN_TARGET - st.skinLuma, T.SKIN_MID[0], T.SKIN_MID[1]), ramp(COLOR.SKIN_AREA, st.skin) * T.SKIN_WEIGHT)
  const raw = ideal - cur
  // 한쪽으로 몰린 히스토그램(노출 실수)은 끝까지, 끝까지 쓴 히스토그램은 덜 당긴다
  const fix = raw > 0 ? 1 - ramp(T.HEADROOM, top) : ramp(T.FOOTROOM, floor) * (1 - sc.haze)
  let delta = Math.sign(raw) * Math.max(0, Math.abs(raw) - T.MID_DEADBAND * (1 - fix))
  if (delta < 0) delta *= ramp(T.DARKEN_TOP, top) * (1 - T.CLIP_KEEP * ramp(T.CLIP_AREA, st.srcClip))
  const pull = Math.min(1, lerp(T.PULL_KEEP, T.PULL_FIX, fix) * tone.pull)
  // 덜 당기는 컨셉(야경)은 상한도 그만큼 낮다
  const duskPull = Math.min(1, tone.pull)
  let goal = cur + delta * pull
  if (goal > cur) goal = lerp(goal, Math.min(goal, cur * lerp(1, T.DUSK_MID_GAIN, duskPull)), dusk)
  const target = clamp(goal + tone.midShift, T.TARGET_RANGE[0], T.TARGET_RANGE[1])
  // 밝은 곳까지 다 쓴 사진을 밝힐 때는 노출과 그림자가 나눠 맡는다
  const share = target > cur ? lerp(T.EXPOSURE_SHARE, 1, fix) : 1
  const targetEv = cur + (target - cur) * share
  const evMax = Math.min(lerp(T.EV_MAX, T.NIGHT_EV_MAX, sc.night), lerp(T.EV_MAX, T.DUSK_EV_MAX * duskPull, dusk))

  sim.setGains(gains)
  sim.run(ZERO_SIM)
  // 흰 배경 사진에서만 배경을 흰색으로 맞춘다
  const anchor = tone.anchor && st.paper >= T.ANCHOR_MIN ? tone.anchor : null
  const anchorLevel = anchor ? lerp(sim.pct(anchor.q), anchor.level, st.paper) : 0
  const hotAllow = Math.max(anchor ? lerp(T.HOT_ALLOW, tone.hotAllow ?? T.HOT_ALLOW, st.paper) : T.HOT_ALLOW, sim.hot() + T.HOT_GROW)
  const p: SimParams = { ...ZERO_SIM, dehaze }
  const over = (q: SimParams): number => (sim.run(q).hot() > hotAllow ? 1 : -1)

  let midKeep = target

  // 노출로 중간 밝기를 goal 에. 풀이 도중에는 그림자를 빼고 잰다(그림자는 따로 제 몫을 맡는다)
  const solveExposure = (goal: number, last: boolean): void => {
    if (anchor) p.ev = bisect((ev) => sim.run({ ...p, ev }).pct(anchor.q) - anchorLevel, T.ANCHOR_EV[0], T.ANCHOR_EV[1])
    else p.ev = bisect((ev) => sim.run({ ...p, ev, shadows: last ? p.shadows : Math.min(p.shadows, 0) }).mid() - goal, T.EV_MIN, evMax)
    if (p.ev > 0) {
      // 하이라이트로 막아도 넘치면 노출을 줄이고 나머지는 그림자로
      const guard = { ...p, highlights: Math.min(p.highlights, -T.HL_GUARD) }
      if (over(guard) > 0) p.ev = bisect((ev) => over({ ...guard, ev }), 0, p.ev)
    }
  }

  for (let pass = 0; pass < T.PASSES; pass++) {
    solveExposure(targetEv, false)

    // 하이라이트 보호
    const noHl = { ...p, highlights: 0 }
    let hlNeed = 0
    const hotNow = sim.run(noHl).hot()
    if (hotNow > hotAllow) {
      // 내려서 줄어드는 만큼만(작은 불빛처럼 길잡이가 어두운 곳은 안 줄어든다)
      const best = sim.run({ ...p, highlights: -T.HL_LIMIT }).hot()
      const goal = Math.max(hotAllow, best + T.HL_EFFECT)
      if (hotNow > goal) hlNeed = bisect((x) => (sim.run({ ...p, highlights: x }).hot() > goal ? 1 : -1), -T.HL_LIMIT, 0)
    }
    const brightFrac = sim.run(noHl).above(ANALYZE.BRIGHT_LEVEL)
    const hlMass = anchor ? 0 : -T.HL_MASS_MAX * ramp(T.HL_MASS, brightFrac) * (1 - T.HL_HIGHKEY_KEEP * sc.highKey)
    const hlBase = Math.min(hlNeed, hlMass)
    // 이미 내린 만큼 컨셉 몫은 줄인다
    // 밝은 곳을 더 밝히는 컨셉 몫은 흰 배경 사진에서만
    const hlAdd = tone.highlights < 0 ? roomedNeg(tone.highlights, ramp(T.HL_ROOM, brightFrac)) * (1 + hlBase / T.HL_LIMIT) : tone.highlights * (anchor ? st.paper : 0)
    p.highlights = clamp(hlBase + hlAdd, -100, 100)

    // 그림자 열기
    const noSh = sim.run({ ...p, shadows: 0 })
    const darkFrac = noSh.below(ANALYZE.DARK_LEVEL)
    const short = anchor ? 0 : target - noSh.mid()
    const keepDark = Math.max(sc.night, sc.lowKey, dusk)
    const shMass = T.SH_MASS_MAX * ramp(T.SH_MASS, darkFrac) * (1 - T.SH_NIGHT_KEEP * keepDark)
    let shNeed = 0
    if (short > T.ENDPOINT_TOL) {
      // 노출만으로 목표에 갔다면 어두운 쪽이 닿았을 밝기까지 연다(밝은 곳은 그대로 둔 채)
      const evFull = bisect((ev) => sim.run({ ...p, ev, shadows: 0 }).mid() - target, p.ev, T.EV_MAX)
      const lowGoal = sim.run({ ...p, ev: evFull, shadows: 0 }).pct(T.SHADOW_Q)
      // 상한에 걸려 모자란 밝기는 그림자로 메우지 않는다
      shNeed = bisect((x) => sim.run({ ...p, shadows: x }).pct(T.SHADOW_Q) - lowGoal, 0, lerp(T.SH_LIMIT, T.SH_NIGHT_LIMIT, keepDark)) * (1 - dusk)
    }
    const shBase = Math.max(shMass, shNeed) + T.SH_BACKLIT * sc.backlit
    const shAdd = roomed(tone.shadows, ramp(T.SH_ROOM, darkFrac)) * (tone.shadows > 0 ? (1 - Math.min(1, shBase / T.SH_LIMIT) * T.SH_SHARE_CUT) * (1 - T.DUSK_SHADOW_CUT * dusk) : 1)
    p.shadows = clamp(shBase + shAdd, -100, 100)
    midKeep = clamp(sim.run({ ...p, contrast: 0, whites: 0, blacks: 0 }).mid(), Math.min(target, targetEv), Math.max(target, targetEv))

    // 대비 폭
    sim.linearStage(p)
    const show = (q: SimParams): Sim => {
      sim.displayStage(q)
      return sim
    }
    const span0 = show({ ...p, contrast: 0 }).span()
    let c = 0
    const lack = T.SPAN_TARGET + tone.span - span0 - T.SPAN_DEADBAND
    if (lack > 0) {
      // 야경 · 하이키의 좁은 폭은 장면 성격, 피부가 넓으면 대비를 아낀다
      const keep = (1 - sc.night) * (1 - T.DUSK_CONTRAST_KEEP * dusk) * (1 - T.CONTRAST_HIGHKEY_CUT * sc.highKey) * (1 - T.CONTRAST_SKIN_CUT * skinF)
      const goal = span0 + lack * T.CONTRAST_PULL * keep
      c = Math.min(T.CONTRAST_GAIN * lack * keep, bisect((x) => show({ ...p, contrast: x }).span() - goal, 0, T.CONTRAST_MAX * keep))
    } else if (span0 > T.SPAN_HIGH) {
      c = -T.CONTRAST_SOFTEN * ramp([T.SPAN_HIGH, T.SPAN_TOP], span0)
    }
    p.contrast = clamp(c + roomed(tone.contrast, 1 - ramp(T.SPAN_ROOM, span0)), -100, 100)

    // 끝점
    const wq = show({ ...p, whites: 0 }).pct(T.WHITE_Q)
    let wv = 0
    if (wq < T.WHITE_TARGET - T.ENDPOINT_TOL) {
      const goal = wq + (T.WHITE_TARGET - wq) * T.ENDPOINT_PULL * tone.endpoint * (1 - T.NIGHT_WHITE_KEEP * sc.night) * (1 - T.DUSK_WHITE_KEEP * dusk)
      wv = bisect((x) => show({ ...p, whites: x }).pct(T.WHITE_Q) - goal, 0, lerp(T.WHITES_LIMIT, T.DUSK_ENDPOINT_LIMIT, dusk))
    }
    wv += roomed(tone.whites, 1 - ramp(T.WHITE_ROOM, wq))
    if (wv > 0 && show({ ...p, whites: wv }).hot() > hotAllow) wv = bisect((x) => (show({ ...p, whites: x }).hot() > hotAllow ? 1 : -1), 0, wv)
    p.whites = clamp(wv, -100, 100)

    const bq = show({ ...p, blacks: 0 }).pct(T.BLACK_Q)
    let bv = 0
    if (bq > T.BLACK_TARGET + T.ENDPOINT_TOL) {
      const soft = (1 - T.SOFT_BLACK_KEEP * Math.max(sc.highKey, sc.haze * T.HAZE_BLACK_KEEP)) * (1 - T.NIGHT_BLACK_KEEP * sc.night) * (1 - T.DUSK_BLACK_KEEP * dusk)
      const goal = bq - (bq - T.BLACK_TARGET) * T.ENDPOINT_PULL * tone.endpoint * soft
      bv = bisect((x) => show({ ...p, blacks: x }).pct(T.BLACK_Q) - goal, -lerp(T.BLACKS_LIMIT, T.DUSK_ENDPOINT_LIMIT, dusk), 0)
    }
    const crushed = show({ ...p, blacks: bv }).below(T.CRUSH_LEVEL)
    bv += roomedNeg(tone.blacks, 1 - ramp(T.CRUSH_ROOM, crushed))
    p.blacks = clamp(bv, -100, 100)
  }
  // 대비 · 끝점이 옮긴 중간 밝기를 되돌린다
  solveExposure(midKeep, true)
  // 그래도 넘치면 화이트 → 노출 순으로 물린다
  if (over(p) > 0) {
    if (p.whites > 0) p.whites = bisect((x) => over({ ...p, whites: x }), 0, p.whites)
    if (p.ev > 0 && over(p) > 0) p.ev = bisect((ev) => over({ ...p, ev }), 0, p.ev)
  }
  sim.setGains([1, 1, 1])

  return { exposure: p.ev, contrast: p.contrast, highlights: p.highlights, shadows: p.shadows, whites: p.whites, blacks: p.blacks }
}

// ───────── 전체 ─────────

const wheel = (w: Partial<GradeWheel> | undefined): GradeWheel => ({ h: w?.h ?? 0, s: w?.s ?? 0, l: w?.l ?? 0 })

function compute(st: Stats, spec: ConceptSpec): TonePart {
  const out = defaultTone()
  const sc = st.scores
  const wb = planWb(st, spec)
  out.wb = { temp: wb.temp, tint: wb.tint }

  const colored = ramp(COLOR.SAT_GRAY, st.saturation)
  const satRoom = 1 - ramp(COLOR.SAT_ROOM, st.saturation)
  const skinF = ramp(COLOR.SKIN_AREA, st.skin) * spec.skinProtect
  const pr = spec.presence

  const dehaze = COLOR.DEHAZE_MAX * sc.haze + (pr.dehaze > 0 ? pr.dehaze * (COLOR.DEHAZE_ADD_FLOOR + (1 - COLOR.DEHAZE_ADD_FLOOR) * sc.haze) : pr.dehaze)
  out.light = solveLight(st, spec, simFor(st), wbGains(clamp(wb.temp, -100, 100), clamp(wb.tint, -100, 100)), clamp(dehaze, -100, 100))

  const dull = clamp((COLOR.SAT_TARGET - st.satTop) / COLOR.SAT_TARGET, 0, 1) * (1 - COLOR.VIBRANCE_SKIN_CUT * ramp(COLOR.SKIN_AREA, st.skin))
  const detailCut = (v: number): number => (v > 0 ? v * (1 - COLOR.CLARITY_NOISE_CUT * st.noise) * (1 - skinF) : v)
  out.presence = {
    texture: detailCut(pr.texture),
    clarity: detailCut(pr.clarity),
    dehaze,
    vibrance: colored * Math.min(COLOR.VIBRANCE_MAX, COLOR.VIBRANCE_GAIN * dull) + (pr.vibrance > 0 ? roomed(pr.vibrance, satRoom) * (1 - COLOR.VIBRANCE_SKIN_CUT * skinF) * colored : pr.vibrance),
    saturation: pr.saturation > 0 ? pr.saturation * satRoom * colored : pr.saturation,
  }

  // 세부 — RAW 는 카메라가 하던 선명 · 색 노이즈 줄이기를 기본으로
  const raw = st.linearSource
  const lift = Math.max(0, out.light.exposure) + Math.max(0, out.light.shadows) / 100
  const noise = clamp(st.noise * (1 + COLOR.LIFT_NOISE * lift), 0, 1)
  let nr = noise * COLOR.NR_MAX + spec.detail.noise * (COLOR.NR_ADD_FLOOR + (1 - COLOR.NR_ADD_FLOOR) * Math.max(noise, sc.night))
  if (out.light.exposure > COLOR.LIFT_FLOOR_EV) nr = Math.max(nr, COLOR.LIFT_FLOOR_NR * (out.light.exposure - COLOR.LIFT_FLOOR_EV + 1))
  const sharpen = Math.max(spec.detail.sharpen, raw ? COLOR.RAW_SHARPEN : 0) * (1 - COLOR.SHARPEN_NOISE_CUT * noise)
  out.detail = {
    sharpen,
    sharpenRadius: out.detail.sharpenRadius,
    sharpenMasking: sharpen > 0 ? COLOR.RAW_MASKING + COLOR.MASKING_NOISE * noise + COLOR.MASKING_SKIN * skinF : 0,
    noise: nr,
    colorNoise: Math.max(noise * COLOR.COLOR_NR_MAX, raw ? COLOR.RAW_COLOR_NR : 0),
  }

  const fx = { ...out.effects, ...spec.effects }
  fx.vignette *= 1 - COLOR.VIGNETTE_HIGHKEY_CUT * sc.highKey
  fx.grain *= 1 - COLOR.GRAIN_NOISE_CUT * st.noise
  out.effects = fx

  const g = spec.grading
  out.grading = {
    shadows: wheel(g?.shadows),
    midtones: wheel(g?.midtones),
    highlights: wheel(g?.highlights),
    global: wheel(g?.global),
    blending: g?.blending ?? out.grading.blending,
    balance: g?.balance ?? out.grading.balance,
  }
  out.hsl = { hue: bands(spec.hsl?.hue), sat: bands(spec.hsl?.sat), lum: bands(spec.hsl?.lum) }
  out.mono = { on: !!spec.mono, mix: bands(spec.mono?.mix) }
  if (spec.curve) out.curve = { ...identityCurveSet(), rgb: spec.curve.map((q) => [q[0], q[1]] as CurvePoint) }
  return out
}

// ───────── 세기 · 범위 ─────────

const fit = (path: string, v: number): number => {
  const s = SLIDERS[path]
  if (!s) return v
  const r = Math.round(clamp(v, s.min, s.max) / s.step) * s.step
  return Number(clamp(r, s.min, s.max).toFixed(4)) + 0
}

function scaleSection<K extends 'wb' | 'light' | 'presence' | 'detail' | 'effects'>(key: K, val: TonePart[K], def: TonePart[K], k: number): TonePart[K] {
  const out = {} as Record<string, number>
  for (const [name, d] of Object.entries(def as unknown as Record<string, number>)) {
    // 숫자 아닌 값(색 알갱이)은 사용자 몫 — 내지 않는다
    if (typeof d !== 'number') continue
    const v = (val as unknown as Record<string, number>)[name]
    out[name] = fit(`${key}.${name}`, d + (v - d) * k)
  }
  return out as unknown as TonePart[K]
}

const scaleBands = (a: number[], k: number, path: string): number[] => a.map((v) => fit(path, v * k))

const round0 = (v: number): number => Math.round(v) + 0

const scaleWheel = (w: GradeWheel, k: number): GradeWheel => {
  const s = round0(clamp(w.s * k, 0, 100))
  const l = round0(clamp(w.l * k, -100, 100))
  return { h: s === 0 ? 0 : w.h, s, l }
}

const scaleCurve = (pts: CurvePoint[], k: number): CurvePoint[] => {
  const out = pts.map((q) => [q[0], Number(clamp(q[0] + (q[1] - q[0]) * k, 0, 1).toFixed(4))] as CurvePoint)
  // 항등이 되면 기본 모양으로
  return out.every((q) => q[0] === q[1]) ? identityCurveSet().rgb : out
}

/** 기본값 ↔ 계산값을 세기로 섞고 슬라이더 범위 · 걸음에 맞춘다 */
function withStrength(full: TonePart, strength: number): TonePart {
  const k = clamp(strength, STRENGTH.MIN, STRENGTH.MAX) / 100
  const d = defaultTone()
  return {
    wb: scaleSection('wb', full.wb, d.wb, k),
    light: scaleSection('light', full.light, d.light, k),
    presence: scaleSection('presence', full.presence, d.presence, k),
    detail: scaleSection('detail', full.detail, d.detail, k),
    effects: scaleSection('effects', full.effects, d.effects, k),
    curve: { rgb: scaleCurve(full.curve.rgb, k), r: scaleCurve(full.curve.r, k), g: scaleCurve(full.curve.g, k), b: scaleCurve(full.curve.b, k) },
    hsl: { hue: scaleBands(full.hsl.hue, k, 'hsl.*'), sat: scaleBands(full.hsl.sat, k, 'hsl.*'), lum: scaleBands(full.hsl.lum, k, 'hsl.*') },
    grading: {
      shadows: scaleWheel(full.grading.shadows, k),
      midtones: scaleWheel(full.grading.midtones, k),
      highlights: scaleWheel(full.grading.highlights, k),
      global: scaleWheel(full.grading.global, k),
      blending: fit('grading.blending', d.grading.blending + (full.grading.blending - d.grading.blending) * k),
      balance: fit('grading.balance', d.grading.balance + (full.grading.balance - d.grading.balance) * k),
    },
    mono: { on: full.mono.on && k > 0, mix: scaleBands(full.mono.mix, k, 'mono.mix.*') },
  }
}

// ───────── 밖으로 ─────────

const cache = new WeakMap<Stats, Map<string, TonePart>>()
const reanalyzed = new WeakMap<Stats, Map<string, Stats>>()

// 분석 때와 다른 정보(선형 여부 · ISO)가 오면 원본으로 다시 분석
function resolveStats(stats: ImageStats, opts?: AutoOptions): Stats | null {
  if (!isStats(stats) || stats.empty || !stats.sampleCount) return null
  const linear = opts?.linearSource
  const iso = opts?.meta?.iso
  const needLinear = linear !== undefined && linear !== stats.linearSource
  const needIso = !!iso && iso > 0 && stats.iso !== iso
  if (!needLinear && !needIso) return stats
  const key = `${linear ?? stats.linearSource}|${iso ?? stats.iso ?? ''}`
  let m = reanalyzed.get(stats)
  if (!m) reanalyzed.set(stats, (m = new Map()))
  let s = m.get(key)
  if (!s) {
    s = analyzeImage(stats.source, {
      linearSource: linear ?? stats.linearSource,
      whiteLevel: needLinear ? undefined : stats.whiteLevel,
      meta: opts?.meta ?? (stats.iso ? ({ iso: stats.iso } as AutoOptions['meta']) : undefined),
    })
    m.set(key, s)
  }
  return s.empty ? null : s
}

/** 세기 100 의 계산값(컨셉별로 한 번만 푼다) */
export function solveConcept(stats: ImageStats, conceptId: string, opts?: AutoOptions): TonePart | null {
  const st = resolveStats(stats, opts)
  if (!st) return null
  const spec = getSpec(conceptId)
  let m = cache.get(st)
  if (!m) cache.set(st, (m = new Map()))
  let full = m.get(spec.id)
  if (!full) m.set(spec.id, (full = compute(st, spec)))
  return full
}

export function autoAdjust(stats: ImageStats, conceptId: string, opts?: AutoOptions): TonePatch {
  const full = solveConcept(stats, conceptId, opts) ?? defaultTone()
  return withStrength(full, opts?.strength ?? STRENGTH.DEFAULT)
}

/** 밝기만 */
export function autoTone(stats: ImageStats): TonePatch {
  const full = solveConcept(stats, DEFAULT_CONCEPT) ?? defaultTone()
  return { light: withStrength(full, STRENGTH.DEFAULT).light }
}

/** 화이트밸런스만 — 눌러서 고르는 기능이라 신뢰도가 낮아도 더 많이 고친다 */
export function autoWb(stats: ImageStats): TonePatch {
  const st = resolveStats(stats)
  if (!st) return { wb: { temp: 0, tint: 0 } }
  const e = st.wb
  const frac = e.magnitude < WB.DEADBAND ? 0 : lerp(WB.MANUAL_FLOOR, 1, e.confidence)
  return { wb: { temp: fit('wb.temp', e.temp * frac), tint: fit('wb.tint', e.tint * frac) } }
}

/**
 * RAW 를 처음 열 때의 세부 값 — 카메라가 하던 선명 · 노이즈 줄이기 몫(자동의 바탕과 같은 숫자).
 * ISO 가 높으면 선명을 줄이고 가장자리만, 노이즈는 더 줄인다
 */
export function rawDetail(meta?: Pick<ImageMeta, 'iso'> | null): EditParams['detail'] {
  const iso = meta?.iso
  const n = iso && iso > 0 ? ramp([Math.log2(SCENE.ISO[0]), Math.log2(SCENE.ISO[1])], Math.log2(iso)) : 0
  return {
    sharpen: fit('detail.sharpen', COLOR.RAW_SHARPEN * (1 - COLOR.SHARPEN_NOISE_CUT * n)),
    sharpenRadius: defaultParams().detail.sharpenRadius,
    sharpenMasking: fit('detail.sharpenMasking', COLOR.RAW_MASKING + COLOR.MASKING_NOISE * n),
    noise: fit('detail.noise', n * COLOR.NR_MAX),
    colorNoise: fit('detail.colorNoise', Math.max(n * COLOR.COLOR_NR_MAX, COLOR.RAW_COLOR_NR)),
  }
}

/** 장면에 어울리는 컨셉 */
export function suggestConcept(stats: ImageStats): string {
  const st = resolveStats(stats)
  if (!st) return DEFAULT_CONCEPT
  if (st.scores.night >= SUGGEST.SCORE) return 'night'
  if (st.scores.backlit >= SUGGEST.SCORE) return 'backlight'
  if (st.skin >= SUGGEST.SKIN) return 'portrait'
  if (st.sky + st.green >= SUGGEST.NATURE) return 'landscape'
  return DEFAULT_CONCEPT
}

export interface Prediction {
  /** 표시 밝기 */
  mid: number
  p01: number
  p05: number
  p50: number
  p95: number
  p99: number
  span: number
  /** 새로 넘친 비율(원본에서 이미 넘친 곳 제외) */
  hot: number
}

/** 편집값을 적용한 뒤의 밝기를 모델로 예측(시험 · 엔진과 맞추기용) */
export function predict(stats: ImageStats, patch: TonePatch = {}, opts?: AutoOptions): Prediction | null {
  const st = resolveStats(stats, opts)
  if (!st) return null
  const sim = simFor(st)
  const l = patch.light ?? {}
  sim.setGains(wbGains(patch.wb?.temp ?? 0, patch.wb?.tint ?? 0))
  sim.run({
    ev: l.exposure ?? 0,
    highlights: l.highlights ?? 0,
    shadows: l.shadows ?? 0,
    dehaze: patch.presence?.dehaze ?? 0,
    contrast: l.contrast ?? 0,
    whites: l.whites ?? 0,
    blacks: l.blacks ?? 0,
  })
  const out: Prediction = { mid: sim.mid(), p01: sim.pct(0.01), p05: sim.pct(0.05), p50: sim.pct(0.5), p95: sim.pct(0.95), p99: sim.pct(0.99), span: sim.span(), hot: sim.hot() }
  sim.setGains([1, 1, 1])
  return out
}
