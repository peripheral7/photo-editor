// 흑백 — 색 필터 효과는 mono.mix(색상별 밝기), 인화 톤은 grading
// 값 = 세기 100 에서 편집값에 더할 양. blending 은 기본 50 에 더할 값
import type { Look } from '../../core/types'
import { bands, grain, vignette, wheel } from '../define'

export const MONO: Look[] = [
  {
    id: 'bw-neutral',
    group: 'mono',
    name: { ko: '중립 흑백', en: 'Neutral' },
    desc: { ko: '꾸밈없는 흑백', en: 'Plain black and white' },
    patch: {
      light: { contrast: 6 },
      mono: { on: true, mix: bands({}) },
    },
  },
  {
    // 가파른 S 곡선 · 깊은 검정
    id: 'bw-contrast',
    group: 'mono',
    name: { ko: '강한 대비', en: 'High Contrast' },
    desc: { ko: '검정이 깊고 흰색이 밝아요', en: 'Deep blacks, bright whites' },
    patch: {
      light: { contrast: 22, highlights: 4, whites: 10, blacks: -16 },
      presence: { clarity: 14 },
      curve: {
        rgb: [
          [0, 0],
          [0.25, 0.19],
          [0.5, 0.5],
          [0.75, 0.81],
          [1, 1],
        ],
      },
      mono: { on: true, mix: bands({ red: 6, orange: 8, blue: -12 }) },
    },
  },
  {
    // 낮은 대비 · 밝은 피부 · 번짐
    id: 'bw-soft',
    group: 'mono',
    name: { ko: '부드러운 흑백', en: 'Soft' },
    desc: { ko: '대비가 낮고 결이 고와요', en: 'Low contrast with a gentle glow' },
    patch: {
      light: { contrast: -16, highlights: -18, shadows: 22, blacks: 6 },
      presence: { texture: -8, clarity: -12 },
      curve: {
        rgb: [
          [0, 0],
          [0.5, 0.53],
          [1, 0.97],
        ],
      },
      mono: { on: true, mix: bands({ red: 6, orange: 12, yellow: 6 }) },
      effects: { glow: 14 },
    },
  },
  {
    // 고감도 흑백 필름: 굵은 그레인 · 눌린 발끝
    id: 'bw-grain',
    group: 'mono',
    name: { ko: '필름 그레인', en: 'Film Grain' },
    desc: { ko: '입자가 굵은 보도 사진 느낌', en: 'Coarse grain, reportage feel' },
    patch: {
      light: { contrast: 16, shadows: 6, blacks: -8 },
      presence: { clarity: 6 },
      curve: {
        rgb: [
          [0, 0],
          [0.12, 0.08],
          [0.5, 0.5],
          [0.85, 0.88],
          [1, 0.98],
        ],
      },
      mono: { on: true, mix: bands({ red: 10, orange: 6, yellow: 6, aqua: -8, blue: -12 }) },
      effects: { ...grain(42, 38, 65) },
    },
  },
  {
    // 붉은 필터: 파란 하늘이 어둡고 구름이 도드라진다
    id: 'bw-red',
    group: 'mono',
    name: { ko: '붉은 필터', en: 'Red Filter' },
    desc: { ko: '하늘이 어둡고 구름이 도드라져요', en: 'Dark skies, standout clouds' },
    patch: {
      light: { contrast: 12, highlights: -8 },
      presence: { dehaze: 6 },
      mono: { on: true, mix: bands({ red: 45, orange: 32, yellow: 14, green: -18, aqua: -45, blue: -60, purple: -25, magenta: 12 }) },
    },
  },
  {
    // 초록 필터: 풀잎이 밝고 피부 · 입술에 깊이가 생긴다
    id: 'bw-green',
    group: 'mono',
    name: { ko: '초록 필터', en: 'Green Filter' },
    desc: { ko: '풀잎이 밝고 피부에 깊이가 생겨요', en: 'Bright foliage, richer skin' },
    patch: {
      light: { contrast: 6, shadows: 6 },
      mono: { on: true, mix: bands({ red: -22, orange: -6, yellow: 18, green: 36, aqua: 10, blue: -16, purple: -22, magenta: -26 }) },
    },
  },
  {
    // 적외선 필름 흉내: 잎은 하얗게, 하늘은 검게, 밝은 곳이 번진다
    id: 'bw-infrared',
    group: 'mono',
    name: { ko: '적외선 느낌', en: 'Infrared' },
    desc: { ko: '잎은 하얗게, 하늘은 검게', en: 'White foliage under a black sky' },
    patch: {
      light: { contrast: 14, highlights: -10, blacks: -6 },
      presence: { clarity: -4 },
      mono: { on: true, mix: bands({ red: -10, orange: 10, yellow: 55, green: 85, aqua: -45, blue: -75, purple: -40, magenta: -10 }) },
      effects: { ...grain(16, 34, 55), glow: 30 },
    },
  },
  {
    // 세피아 조색: 전 구간 갈색, 밝은 곳은 크림
    id: 'bw-sepia',
    group: 'mono',
    name: { ko: '세피아', en: 'Sepia' },
    desc: { ko: '갈색으로 물들인 흑백', en: 'Brown-toned monochrome' },
    patch: {
      light: { contrast: -4 },
      mono: { on: true, mix: bands({ orange: 6 }) },
      grading: { shadows: wheel(30, 18), midtones: wheel(36, 16), highlights: wheel(44, 14), blending: 20 },
      effects: { ...vignette(-12, 45, 70), fade: 8 },
    },
  },
  {
    // 셀레늄 조색: 그림자만 차가운 가지색, 밝은 곳은 거의 중립
    id: 'bw-selenium',
    group: 'mono',
    name: { ko: '셀레늄', en: 'Selenium' },
    desc: { ko: '그림자에 서늘한 보랏빛', en: 'Cool violet in the shadows' },
    patch: {
      light: { contrast: 14, blacks: -10 },
      mono: { on: true, mix: bands({ blue: -6 }) },
      grading: { shadows: wheel(268, 22), midtones: wheel(280, 10), highlights: wheel(35, 6), balance: -15 },
    },
  },
  {
    // 청사진 인화: 깊은 감청색, 종이 흰색은 살짝 죽인다
    id: 'bw-cyanotype',
    group: 'mono',
    name: { ko: '청사진', en: 'Cyanotype' },
    desc: { ko: '깊은 감청색 한 가지 색', en: 'A single deep Prussian blue' },
    patch: {
      light: { contrast: 8, highlights: -6, blacks: 4 },
      curve: {
        rgb: [
          [0, 0],
          [0.5, 0.5],
          [1, 0.96],
        ],
      },
      mono: { on: true, mix: bands({ aqua: 6, blue: 10 }) },
      grading: { shadows: wheel(216, 30), midtones: wheel(212, 24), highlights: wheel(200, 10), blending: 25 },
    },
  },
  {
    // 누아르: 어둡게 깔고 둘레를 짙게
    id: 'bw-noir',
    group: 'mono',
    name: { ko: '누아르', en: 'Noir' },
    desc: { ko: '어둡고 그림자가 짙어요', en: 'Low-key with heavy shadows' },
    patch: {
      light: { exposure: -0.3, contrast: 30, highlights: 8, shadows: -24, whites: 6, blacks: -22 },
      presence: { clarity: 10 },
      mono: { on: true, mix: bands({ red: -8, orange: 6, green: -10, aqua: -14, blue: -20 }) },
      effects: { ...grain(18, 32, 60), ...vignette(-36, 38, 60) },
    },
  },
  {
    // 매트: 검정을 띄우고 흰색을 죽인 평평한 인화
    id: 'bw-matte',
    group: 'mono',
    name: { ko: '매트', en: 'Matte' },
    desc: { ko: '검정이 떠 있는 평평한 톤', en: 'Flat tones with lifted blacks' },
    patch: {
      light: { contrast: -6, highlights: -14, shadows: 8 },
      presence: { clarity: 4 },
      curve: {
        rgb: [
          [0, 0],
          [0.5, 0.5],
          [1, 0.93],
        ],
      },
      mono: { on: true, mix: bands({ orange: 6 }) },
      grading: { shadows: wheel(220, 5) },
      effects: { ...grain(10, 26, 50), fade: 32 },
    },
  },
]
