// 무드 — 시간과 장소의 빛깔
// 값 = 세기 100 에서 편집값에 더할 양. blending 은 기본 50 에 더할 값
import type { Look } from '../../core/types'
import { bands, vignette, wheel } from '../define'

export const MOOD: Look[] = [
  {
    // 흙빛으로 가라앉힘: 초록 · 파랑을 빼고 따뜻한 회색
    id: 'mood-calm',
    group: 'mood',
    name: { ko: '차분하게', en: 'Calm' },
    desc: { ko: '초록과 파랑을 덜어 낸 흙빛', en: 'Earthy tones with greens and blues held back' },
    patch: {
      wb: { temp: 4 },
      light: { exposure: -0.08, contrast: 4, highlights: -18, shadows: 8, whites: -8 },
      presence: { vibrance: 4, saturation: -18 },
      hsl: {
        hue: bands({ yellow: -6, green: -14 }),
        sat: bands({ orange: 4, yellow: -14, green: -22, aqua: -20, blue: -24 }),
        lum: bands({ green: -8 }),
      },
      grading: { shadows: wheel(35, 10), highlights: wheel(48, 8) },
      effects: { fade: 8 },
    },
  },
  {
    // 해 뜨기 전: 푸른 그림자 · 옅은 분홍 하늘 · 낮은 대비
    id: 'mood-dawn',
    group: 'mood',
    name: { ko: '새벽', en: 'Dawn' },
    desc: { ko: '푸른 공기와 옅은 분홍빛', en: 'Blue air with a faint pink glow' },
    patch: {
      wb: { temp: -12, tint: 4 },
      light: { exposure: 0.1, contrast: -12, highlights: -10, shadows: 16 },
      presence: { clarity: -8, dehaze: -8, saturation: -8 },
      hsl: { sat: bands({ yellow: -12, green: -12, blue: 8, purple: 8 }) },
      grading: { shadows: wheel(228, 20), midtones: wheel(240, 5), highlights: wheel(330, 10), balance: -5 },
      effects: { fade: 8, glow: 12 },
    },
  },
  {
    // 해 질 녘: 주황 밝은 곳 · 보랏빛 그림자
    id: 'mood-sunset',
    group: 'mood',
    name: { ko: '노을', en: 'Sunset' },
    desc: { ko: '주황빛 하늘과 보랏빛 그림자', en: 'Orange light over violet shadows' },
    patch: {
      wb: { temp: 16, tint: 8 },
      light: { contrast: 10, highlights: -18, shadows: 6 },
      presence: { dehaze: 4, vibrance: 18 },
      hsl: {
        hue: bands({ red: 4, yellow: -12 }),
        sat: bands({ red: 12, orange: 18, yellow: 8, purple: 8, magenta: 10 }),
        lum: bands({ orange: 4, blue: -10 }),
      },
      grading: { shadows: wheel(275, 16), midtones: wheel(15, 6), highlights: wheel(32, 22), balance: 5 },
      effects: { ...vignette(-10), glow: 14 },
    },
  },
  {
    // 깊은 숲: 초록을 에메랄드 쪽으로 돌리고 어둡게
    id: 'mood-forest',
    group: 'mood',
    name: { ko: '숲', en: 'Forest' },
    desc: { ko: '어둡고 깊은 에메랄드 초록', en: 'Dark, deep emerald greens' },
    patch: {
      wb: { temp: -4, tint: -6 },
      light: { contrast: 12, highlights: -16, shadows: -4, blacks: -8 },
      presence: { clarity: 8, dehaze: 4, vibrance: 6 },
      hsl: {
        hue: bands({ yellow: 16, green: 14, aqua: -6 }),
        sat: bands({ orange: 6, yellow: -10, green: 8, blue: -16 }),
        lum: bands({ orange: 6, yellow: -12, green: -18 }),
      },
      grading: { shadows: wheel(165, 16), highlights: wheel(50, 10), balance: -10 },
      effects: { ...vignette(-18, 45, 65) },
    },
  },
  {
    // 네온 거리: 남색 그림자 · 분홍 밝은 곳 · 불빛 번짐
    id: 'mood-city',
    group: 'mood',
    name: { ko: '도시의 밤', en: 'City Night' },
    desc: { ko: '남색 그림자와 분홍 네온', en: 'Indigo shadows and pink neon' },
    patch: {
      wb: { temp: -8, tint: 10 },
      light: { contrast: 18, highlights: -10, shadows: 8, blacks: -10 },
      presence: { clarity: 10, dehaze: 6, vibrance: 20 },
      hsl: {
        hue: bands({ orange: -8, blue: 8, purple: 6 }),
        sat: bands({ yellow: -14, green: -20, aqua: 12, blue: 14, purple: 16, magenta: 18 }),
        lum: bands({ blue: -6 }),
      },
      grading: { shadows: wheel(245, 24), midtones: wheel(280, 5), highlights: wheel(325, 16), blending: 15, balance: -5 },
      effects: { ...vignette(-14), glow: 20 },
    },
  },
]
