// 컨셉 표 — 성격은 자료로, 계산은 adjust.ts 하나로. 값은 「바탕 보정 위에 더하는 양」이고 사진 분석값만큼 줄어든다.
import type { AutoConcept, CurvePoint, EditParams, GradeWheel, HueBand, LocalText } from '../core/types'

export type BandMap = Partial<Record<HueBand, number>>

export interface ConceptSpec {
  id: string
  name: LocalText
  desc: LocalText
  tone: {
    /** 목표 중간 밝기 이동(표시값) */
    midShift: number
    /** 노출을 목표로 당기는 배율 */
    pull: number
    /** 대비 폭 목표 이동 */
    span: number
    contrast: number
    highlights: number
    shadows: number
    whites: number
    blacks: number
    /** 끝점(화이트 · 블랙) 당김 배율 */
    endpoint: number
    /** 새로 넘쳐도 되는 비율(생략 = 기본) */
    hotAllow?: number
    /** 중간 밝기 대신 이 분위수를 이 밝기로 맞춘다(흰 배경) */
    anchor?: { q: number; level: number }
    /** 어두운 장면의 올림 상한을 따르는 몫 0..1 */
    dusk: number
  }
  presence: { texture: number; clarity: number; dehaze: number; vibrance: number; saturation: number }
  wb: {
    /** 색 치우침을 고치는 배율 0..1 */
    correct: number
    temp: number
    tint: number
    /** 밝은 곳(흰 종이)을 무채색 기준으로 */
    from?: 'bright'
  }
  detail: { sharpen: number; noise: number }
  /** 피부가 넓을 때 명료도 · 생동감을 줄이는 정도 0..1 */
  skinProtect: number
  effects?: Partial<EditParams['effects']>
  grading?: Partial<Record<'shadows' | 'midtones' | 'highlights' | 'global', Partial<GradeWheel>>> & { blending?: number; balance?: number }
  hsl?: { hue?: BandMap; sat?: BandMap; lum?: BandMap }
  mono?: { mix: BandMap }
  curve?: CurvePoint[]
}

type Draft = {
  id: string
  name: LocalText
  desc: LocalText
  tone?: Partial<ConceptSpec['tone']>
  presence?: Partial<ConceptSpec['presence']>
  wb?: Partial<ConceptSpec['wb']>
  detail?: Partial<ConceptSpec['detail']>
} & Pick<ConceptSpec, 'effects' | 'grading' | 'hsl' | 'mono' | 'curve'> & { skinProtect?: number }

const spec = (d: Draft): ConceptSpec => ({
  ...d,
  tone: { midShift: 0, pull: 1, span: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, endpoint: 1, dusk: 1, ...d.tone },
  presence: { texture: 0, clarity: 0, dehaze: 0, vibrance: 0, saturation: 0, ...d.presence },
  wb: { correct: 1, temp: 0, tint: 0, ...d.wb },
  detail: { sharpen: 0, noise: 0, ...d.detail },
  skinProtect: d.skinProtect ?? 0.5,
})

export const CONCEPT_SPECS: ConceptSpec[] = [
  spec({
    id: 'balanced',
    name: { ko: '균형', en: 'Balanced' },
    desc: { ko: '밝기와 색을 자연스럽게 맞춰요', en: 'Evens out light and color naturally' },
  }),
  spec({
    id: 'vivid',
    name: { ko: '선명하게', en: 'Vivid' },
    desc: { ko: '색과 대비를 또렷하게 살려요', en: 'Makes color and contrast pop' },
    tone: { span: 0.04, contrast: 14, whites: 6, blacks: -6 },
    presence: { texture: 6, clarity: 12, dehaze: 6, vibrance: 26, saturation: 4 },
    detail: { sharpen: 30 },
  }),
  spec({
    id: 'soft',
    name: { ko: '부드럽게', en: 'Soft' },
    desc: { ko: '밝고 화사하게 풀어 줘요', en: 'Brightens with a gentle, airy feel' },
    tone: { midShift: 0.045, contrast: -10, highlights: -10, shadows: 14, blacks: 8, endpoint: 0.6 },
    presence: { texture: -6, clarity: -12, vibrance: 8 },
    wb: { temp: 4 },
    effects: { glow: 12, fade: 6 },
    skinProtect: 0.2,
  }),
  spec({
    id: 'portrait',
    name: { ko: '인물', en: 'Portrait' },
    desc: { ko: '피부를 부드럽고 따뜻하게 해요', en: 'Softens and warms skin tones' },
    tone: { midShift: 0.02, contrast: -4, highlights: -8, shadows: 10 },
    presence: { texture: -14, clarity: -6, vibrance: 10 },
    wb: { temp: 5, tint: 2 },
    detail: { sharpen: 20 },
    hsl: { sat: { red: -4, orange: -4 }, lum: { orange: 8, red: 3 } },
    effects: { vignette: -8 },
    skinProtect: 0.9,
  }),
  spec({
    id: 'landscape',
    name: { ko: '풍경', en: 'Landscape' },
    desc: { ko: '하늘과 초록을 깊게 살려요', en: 'Deepens skies and greens' },
    tone: { contrast: 8, highlights: -18, shadows: 10, whites: 4, blacks: -6 },
    presence: { texture: 8, clarity: 14, dehaze: 10, vibrance: 22 },
    detail: { sharpen: 35 },
    hsl: { hue: { yellow: 4 }, sat: { green: 10, aqua: 4, blue: 8 }, lum: { blue: -10, green: 4 } },
  }),
  spec({
    id: 'food',
    name: { ko: '음식', en: 'Food' },
    desc: { ko: '따뜻하고 먹음직스럽게 해요', en: 'Warm and appetizing' },
    tone: { midShift: 0.03, contrast: 8, shadows: 6, whites: 6 },
    presence: { texture: 8, clarity: 8, vibrance: 18, saturation: 4 },
    wb: { temp: 7 },
    detail: { sharpen: 30 },
    hsl: { sat: { red: 6, orange: 8, yellow: 6, green: 4 } },
  }),
  spec({
    id: 'night',
    name: { ko: '야경', en: 'Night' },
    desc: { ko: '어둠은 지키고 불빛을 살려요', en: 'Keeps the dark, lifts the lights' },
    tone: { midShift: -0.02, pull: 0.5, contrast: 6, highlights: -28, shadows: 14, blacks: -8 },
    presence: { clarity: 10, dehaze: 8, vibrance: 12 },
    wb: { correct: 0.35 },
    detail: { sharpen: 15, noise: 25 },
  }),
  spec({
    id: 'film',
    name: { ko: '필름 느낌', en: 'Film' },
    desc: { ko: '바랜 톤과 입자를 더해요', en: 'Adds faded tones and grain' },
    tone: { contrast: 4, highlights: -12, blacks: 6, endpoint: 0.6 },
    presence: { clarity: -4, vibrance: -4, saturation: -6 },
    wb: { temp: 4 },
    effects: { grain: 22, grainSize: 30, grainRough: 55, fade: 14, halation: 10, vignette: -10 },
    grading: { shadows: { h: 200, s: 10 }, highlights: { h: 45, s: 10 } },
    curve: [
      [0, 0.035],
      [0.25, 0.23],
      [0.75, 0.78],
      [1, 0.975],
    ],
  }),
  spec({
    id: 'dramatic',
    name: { ko: '드라마틱', en: 'Dramatic' },
    desc: { ko: '명암을 강하게 대비시켜요', en: 'Pushes light against dark' },
    tone: { midShift: -0.03, span: 0.08, contrast: 24, highlights: -30, shadows: 6, whites: 8, blacks: -14 },
    presence: { texture: 10, clarity: 28, dehaze: 12, vibrance: 6, saturation: -6 },
    detail: { sharpen: 30 },
    effects: { vignette: -22 },
  }),
  spec({
    id: 'mono',
    name: { ko: '흑백', en: 'Black & White' },
    desc: { ko: '깊이 있는 흑백으로 바꿔요', en: 'Turns it into a rich monochrome' },
    tone: { span: 0.06, contrast: 14, whites: 6, blacks: -10 },
    presence: { clarity: 12 },
    wb: { correct: 0.5 },
    detail: { sharpen: 25 },
    mono: { mix: { red: 6, orange: 10, yellow: 6, green: -4, aqua: -10, blue: -22, purple: -6 } },
    effects: { grain: 14, vignette: -10 },
    skinProtect: 0.3,
  }),
  spec({
    id: 'clean',
    name: { ko: '깨끗하게', en: 'Clean' },
    desc: { ko: '배경은 하얗게, 글자는 또렷하게 해요', en: 'Whitens the backdrop and crisps up text' },
    tone: { contrast: 12, highlights: 10, shadows: 10, whites: 14, blacks: -6, hotAllow: 0.3, anchor: { q: 0.7, level: 0.93 } },
    presence: { texture: 6, clarity: 6, saturation: -4 },
    wb: { from: 'bright' },
    detail: { sharpen: 35 },
  }),
  spec({
    id: 'backlight',
    name: { ko: '역광 살리기', en: 'Backlight' },
    desc: { ko: '어두워진 주인공을 밝혀요', en: 'Brings back a subject lost in shadow' },
    tone: { midShift: 0.03, contrast: -4, highlights: -32, shadows: 32, blacks: -4, dusk: 0.7 },
    presence: { clarity: 6, vibrance: 10 },
    detail: { sharpen: 20 },
  }),
  spec({
    id: 'golden',
    name: { ko: '노을빛', en: 'Golden' },
    desc: { ko: '따뜻한 빛을 더 깊게 물들여요', en: 'Deepens warm, low-sun light' },
    tone: { contrast: 8, highlights: -18, shadows: 8 },
    presence: { dehaze: 5, vibrance: 18 },
    wb: { correct: 0, temp: 12, tint: 4 },
    hsl: { sat: { red: 6, orange: 10 } },
    grading: { shadows: { h: 260, s: 6 }, highlights: { h: 40, s: 12 } },
    effects: { vignette: -8 },
  }),
]

export const AUTO_CONCEPTS: AutoConcept[] = CONCEPT_SPECS.map(({ id, name, desc }) => ({ id, name, desc }))

export const DEFAULT_CONCEPT = 'balanced'

export const getSpec = (id: string): ConceptSpec => CONCEPT_SPECS.find((c) => c.id === id) ?? CONCEPT_SPECS[0]
