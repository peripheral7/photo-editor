// 인물 · 풍경 · 음식 — 찍은 것에 맞춘 손질
// 값 = 세기 100 에서 편집값에 더할 양
import type { Look } from '../../core/types'
import { bands, grain, vignette, wheel } from '../define'

export const PORTRAIT: Look[] = [
  {
    // 피부(주황 칸)를 밝히고 결을 누른다
    id: 'por-skin',
    group: 'portrait',
    name: { ko: '맑은 피부', en: 'Clear Skin' },
    desc: { ko: '피부가 밝고 결이 고와요', en: 'Brighter, smoother skin' },
    patch: {
      wb: { temp: 3, tint: 2 },
      light: { exposure: 0.1, contrast: -4, highlights: -12, shadows: 14 },
      presence: { texture: -18, clarity: -6, vibrance: 8 },
      hsl: {
        hue: bands({ red: 6, orange: -2 }),
        sat: bands({ red: -6, orange: -8, yellow: -6 }),
        lum: bands({ red: 4, orange: 12 }),
      },
      grading: { highlights: wheel(35, 5) },
      detail: { noise: 10 },
      effects: { glow: 6 },
    },
  },
  {
    // 밝게 넘긴 파스텔: 민트 그림자 · 분홍 밝은 곳 · 옅은 초록
    id: 'por-airy',
    group: 'portrait',
    name: { ko: '화사하게', en: 'Airy' },
    desc: { ko: '밝고 옅은 파스텔', en: 'Bright, light pastels' },
    patch: {
      wb: { temp: 2, tint: 6 },
      light: { exposure: 0.3, contrast: -14, highlights: -24, shadows: 24, whites: 8, blacks: 10 },
      presence: { texture: -6, clarity: -8, vibrance: 10, saturation: -8 },
      curve: {
        rgb: [
          [0, 0],
          [0.25, 0.27],
          [0.5, 0.53],
          [1, 0.985],
        ],
      },
      hsl: {
        hue: bands({ yellow: 6, green: 10 }),
        sat: bands({ orange: -4, yellow: -14, green: -18, blue: -10 }),
        lum: bands({ orange: 8, yellow: 8, green: 14, blue: 10 }),
      },
      grading: { shadows: wheel(165, 8), midtones: wheel(30, 4), highlights: wheel(345, 8) },
      effects: { ...grain(8, 20, 40), glow: 12 },
    },
  },
  {
    // 화보: 색을 덜고 대비 · 또렷함, 피부색만 남긴다
    id: 'por-editorial',
    group: 'portrait',
    name: { ko: '화보', en: 'Editorial' },
    desc: { ko: '색을 덜어 내고 또렷하게', en: 'Pared-back color, crisp detail' },
    patch: {
      wb: { temp: -4 },
      light: { contrast: 18, highlights: -10, shadows: 4, whites: 6, blacks: -8 },
      presence: { texture: 4, clarity: 12, vibrance: 4, saturation: -18 },
      hsl: {
        sat: bands({ red: 6, orange: 4, green: -14, blue: -10 }),
        lum: bands({ orange: 4 }),
      },
      grading: { shadows: wheel(220, 10), highlights: wheel(38, 6) },
      detail: { sharpen: 18 },
      effects: { ...vignette(-12, 50, 70) },
    },
  },
]

export const LANDSCAPE: Look[] = [
  {
    // 먼 곳까지 또렷하게: 디헤이즈 · 명료도 · 그림자 열기
    id: 'land-crisp',
    group: 'landscape',
    name: { ko: '또렷한 풍경', en: 'Crisp Vista' },
    desc: { ko: '먼 곳까지 선명해요', en: 'Sharp all the way to the horizon' },
    patch: {
      light: { contrast: 10, highlights: -22, shadows: 20, whites: 8, blacks: -8 },
      presence: { texture: 10, clarity: 16, dehaze: 16, vibrance: 20 },
      hsl: {
        sat: bands({ green: 8, blue: 8 }),
        lum: bands({ blue: -8 }),
      },
      detail: { sharpen: 20 },
    },
  },
  {
    // 편광 필터처럼: 파랑을 어둡고 진하게
    id: 'land-sky',
    group: 'landscape',
    name: { ko: '깊은 하늘', en: 'Deep Sky' },
    desc: { ko: '하늘이 짙고 구름이 살아나요', en: 'Darker sky, livelier clouds' },
    patch: {
      wb: { temp: 2 },
      light: { contrast: 8, highlights: -26, whites: 6 },
      presence: { dehaze: 10, vibrance: 8 },
      hsl: {
        hue: bands({ aqua: 14, blue: 4 }),
        sat: bands({ aqua: 12, blue: 20 }),
        lum: bands({ aqua: -20, blue: -30, purple: -10 }),
      },
      grading: { highlights: wheel(45, 6) },
    },
  },
  {
    // 누런 풀을 초록으로 돌리고 밝게
    id: 'land-green',
    group: 'landscape',
    name: { ko: '싱그러운 초록', en: 'Lush Green' },
    desc: { ko: '풀과 나무가 밝고 싱싱해요', en: 'Brighter, fresher foliage' },
    patch: {
      wb: { temp: 5, tint: -4 },
      light: { contrast: 6, highlights: -10, shadows: 12 },
      presence: { clarity: 6, vibrance: 14 },
      hsl: {
        hue: bands({ orange: 4, yellow: 18, green: 4 }),
        sat: bands({ yellow: 10, green: 22, aqua: 6 }),
        lum: bands({ yellow: 10, green: 12 }),
      },
      grading: { shadows: wheel(140, 5), highlights: wheel(60, 6) },
    },
  },
]

export const FOOD: Look[] = [
  {
    // 따뜻한 색(빨강 · 주황 · 노랑)을 살리고 결을 세운다
    id: 'food-tasty',
    group: 'food',
    name: { ko: '먹음직스럽게', en: 'Tasty' },
    desc: { ko: '따뜻한 색과 결이 살아나요', en: 'Warm colors and texture come alive' },
    patch: {
      wb: { temp: 6, tint: 3 },
      light: { exposure: 0.12, contrast: 12, highlights: -10, shadows: 10, whites: 6 },
      presence: { texture: 12, clarity: 10, vibrance: 20, saturation: 6 },
      hsl: {
        hue: bands({ yellow: -4 }),
        sat: bands({ red: 12, orange: 12, yellow: 10, green: 6, blue: -10 }),
        lum: bands({ red: 2, orange: 6, yellow: 6 }),
      },
      detail: { sharpen: 15 },
    },
  },
  {
    // 창가 자리: 밝고 흰색이 깨끗하다
    id: 'food-cafe',
    group: 'food',
    name: { ko: '밝은 카페', en: 'Bright Café' },
    desc: { ko: '밝고 흰색이 깨끗해요', en: 'Bright with clean whites' },
    patch: {
      wb: { temp: -4, tint: 2 },
      light: { exposure: 0.3, contrast: -8, highlights: -20, shadows: 22, whites: 14, blacks: 6 },
      presence: { clarity: 4, vibrance: 12, saturation: -6 },
      hsl: {
        sat: bands({ red: 6, orange: 6, yellow: -8, blue: -12 }),
        lum: bands({ orange: 8, yellow: 10 }),
      },
      grading: { shadows: wheel(215, 5), highlights: wheel(40, 4) },
      effects: { fade: 6 },
    },
  },
  {
    // 저녁 식탁: 어둡고 따뜻한 조명, 둘레를 눌러 접시에 눈이 가게
    id: 'food-cozy',
    group: 'food',
    name: { ko: '따뜻한 식탁', en: 'Cozy Table' },
    desc: { ko: '조명이 따뜻한 저녁 식탁', en: 'Dinner under warm light' },
    patch: {
      wb: { temp: 12, tint: 4 },
      light: { exposure: -0.12, contrast: 16, highlights: -14, shadows: -6, blacks: -8 },
      presence: { texture: 8, clarity: 8, vibrance: 12 },
      hsl: {
        sat: bands({ red: 10, orange: 14, yellow: 6, green: -6, aqua: -14, blue: -18 }),
        lum: bands({ orange: 4 }),
      },
      grading: { shadows: wheel(28, 10), midtones: wheel(30, 4), highlights: wheel(44, 12) },
      effects: { ...vignette(-24, 42, 65), glow: 6 },
    },
  },
]
