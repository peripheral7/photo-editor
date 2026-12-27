// 필름 — 네거티브 · 슬라이드의 곡선(발끝 · 어깨), 색상별 치우침, 그레인 · 할레이션
// 값 = 세기 100 에서 편집값에 더할 양. 곡선 점 = [입력, 출력] 화면 값
import type { Look } from '../../core/types'
import { bands, grain, vignette, wheel } from '../define'

export const FILM: Look[] = [
  {
    // 인물용 네거티브: 낮은 대비 · 긴 어깨 · 크림색 밝은 곳 · 올리브 초록
    id: 'film-apricot',
    group: 'film',
    name: { ko: '살구빛 필름', en: 'Apricot Film' },
    desc: { ko: '피부가 부드럽고 밝은 곳이 크림색', en: 'Soft skin and creamy highlights' },
    patch: {
      wb: { temp: 4, tint: 2 },
      light: { exposure: 0.1, contrast: -8, highlights: -18, shadows: 14, blacks: 6 },
      presence: { texture: -6, vibrance: 6, saturation: -6 },
      curve: {
        rgb: [
          [0, 0],
          [0.12, 0.11],
          [0.5, 0.52],
          [0.85, 0.86],
          [1, 0.975],
        ],
      },
      hsl: {
        hue: bands({ red: 4, orange: -2, yellow: -6, green: -12, aqua: -8, blue: -10 }),
        sat: bands({ red: -4, orange: -4, yellow: -10, green: -18, blue: -12 }),
        lum: bands({ orange: 6, green: 4 }),
      },
      grading: { shadows: wheel(185, 8), highlights: wheel(45, 10), balance: 10 },
      effects: { ...grain(14, 22, 45) },
    },
  },
  {
    // 초록이 차갑고 짙은 네거티브: 그림자 초록 · 밝은 곳 옅은 자홍
    id: 'film-evergreen',
    group: 'film',
    name: { ko: '짙은 초록', en: 'Evergreen' },
    desc: { ko: '초록이 깊고 그림자가 서늘해요', en: 'Deep greens with cool shadows' },
    patch: {
      wb: { temp: -4, tint: -4 },
      light: { contrast: 8, highlights: -10, shadows: 6 },
      presence: { vibrance: 8 },
      curve: {
        rgb: [
          [0, 0],
          [0.2, 0.17],
          [0.5, 0.5],
          [0.8, 0.82],
          [1, 1],
        ],
      },
      hsl: {
        hue: bands({ red: -4, yellow: 10, green: 16, aqua: 6, blue: -6 }),
        sat: bands({ red: 4, orange: -6, green: 12, aqua: 8 }),
        lum: bands({ green: -12, blue: -6 }),
      },
      grading: { shadows: wheel(160, 12), highlights: wheel(320, 6), balance: -5 },
      effects: { ...grain(18, 28, 50) },
    },
  },
  {
    // 일상용 네거티브: 누런 밝은 곳 · 빨강 노랑이 진함
    id: 'film-golden',
    group: 'film',
    name: { ko: '황금빛 일상', en: 'Golden Days' },
    desc: { ko: '노랗게 물든 따뜻한 스냅', en: 'Warm, yellow-tinted snapshots' },
    patch: {
      wb: { temp: 10, tint: 4 },
      light: { contrast: 10, highlights: -8, blacks: -4 },
      presence: { vibrance: 12, saturation: 4 },
      curve: {
        b: [
          [0, 0],
          [0.5, 0.47],
          [1, 0.95],
        ],
      },
      hsl: {
        hue: bands({ red: 4, yellow: -8, green: -10 }),
        sat: bands({ red: 10, orange: 8, yellow: 12, aqua: -10, blue: -10 }),
        lum: bands({ yellow: 6, blue: -8 }),
      },
      grading: { shadows: wheel(140, 6), midtones: wheel(38, 6), highlights: wheel(48, 16), balance: 10 },
      effects: { ...grain(22, 32, 55), halation: 6 },
    },
  },
  {
    // 슬라이드: 깊은 검정 · 진한 파랑과 초록 · 가파른 곡선
    id: 'film-slide',
    group: 'film',
    name: { ko: '진한 슬라이드', en: 'Rich Slide' },
    desc: { ko: '검정이 깊고 색이 진해요', en: 'Deep blacks and saturated color' },
    patch: {
      wb: { temp: 3, tint: 5 },
      light: { contrast: 14, highlights: -6, shadows: -8, whites: 6, blacks: -10 },
      presence: { clarity: 6, vibrance: 22, saturation: 10 },
      curve: {
        rgb: [
          [0, 0],
          [0.15, 0.1],
          [0.5, 0.5],
          [0.85, 0.9],
          [1, 1],
        ],
      },
      hsl: {
        hue: bands({ green: 6, blue: 4 }),
        sat: bands({ red: 10, yellow: 6, green: 14, aqua: 8, blue: 16 }),
        lum: bands({ red: -4, green: -6, blue: -14 }),
      },
      grading: { shadows: wheel(250, 6), highlights: wheel(40, 5) },
      effects: { ...grain(6, 18, 40) },
    },
  },
  {
    // 교차 현상: 채널 곡선이 어긋남 — 밝은 곳 연두, 그림자 파랑
    id: 'film-cross',
    group: 'film',
    name: { ko: '차가운 크로스', en: 'Cold Cross' },
    desc: { ko: '밝은 곳은 연두, 그림자는 파랑', en: 'Lime highlights over blue shadows' },
    patch: {
      wb: { temp: -6, tint: -6 },
      light: { contrast: 14, blacks: -6 },
      presence: { vibrance: 14 },
      curve: {
        r: [
          [0, 0],
          [0.25, 0.19],
          [0.5, 0.5],
          [0.75, 0.82],
          [1, 1],
        ],
        g: [
          [0, 0],
          [0.25, 0.24],
          [0.5, 0.54],
          [0.75, 0.8],
          [1, 1],
        ],
        b: [
          [0, 0.08],
          [0.5, 0.5],
          [1, 0.9],
        ],
      },
      hsl: { sat: bands({ yellow: 10, aqua: 10 }) },
      grading: { shadows: wheel(225, 10), highlights: wheel(75, 7) },
      effects: { ...grain(16, 30, 55), ...vignette(-12) },
    },
  },
  {
    // 텅스텐용 영화 필름: 푸른 바탕 · 불빛 둘레 붉은 번짐
    id: 'film-tungsten',
    group: 'film',
    name: { ko: '밤의 텅스텐', en: 'Tungsten Night' },
    desc: { ko: '푸른 밤과 불빛 둘레의 붉은 번짐', en: 'Blue night with red halos around lights' },
    patch: {
      wb: { temp: -22, tint: 2 },
      light: { contrast: 10, highlights: -12, shadows: 8, blacks: -4 },
      presence: { vibrance: 6 },
      curve: {
        rgb: [
          [0, 0],
          [0.1, 0.08],
          [0.5, 0.5],
          [0.9, 0.9],
          [1, 0.97],
        ],
      },
      hsl: {
        hue: bands({ orange: -6, blue: -10 }),
        sat: bands({ red: 14, orange: 6, green: -14, aqua: 10 }),
        lum: bands({ red: 4 }),
      },
      grading: { shadows: wheel(195, 16), midtones: wheel(200, 5), highlights: wheel(25, 7), balance: -10 },
      effects: { ...grain(26, 34, 60), ...vignette(-10), glow: 8, halation: 24 },
    },
  },
]
