// 빈티지 — 바랜 검정, 누런 인화지, 어긋난 채널
// 값 = 세기 100 에서 편집값에 더할 양. 검정 띄우기는 곡선과 fade 중 한쪽만
import type { Look } from '../../core/types'
import { bands, grain, vignette, wheel } from '../define'

export const VINTAGE: Look[] = [
  {
    // 햇빛에 바랜 인화: 검정이 뜨고 흰색이 누렇다
    id: 'vin-faded',
    group: 'vintage',
    name: { ko: '바랜 사진', en: 'Faded Print' },
    desc: { ko: '검정이 뜨고 색이 옅어요', en: 'Lifted blacks, thinned color' },
    patch: {
      wb: { temp: 6, tint: 4 },
      light: { contrast: -12, highlights: -12, whites: -8 },
      presence: { vibrance: -4, saturation: -18 },
      curve: {
        rgb: [
          [0, 0],
          [0.5, 0.5],
          [1, 0.94],
        ],
      },
      grading: { shadows: wheel(300, 8), highlights: wheel(52, 14), balance: 5 },
      effects: { ...grain(10, 26, 50), fade: 30 },
    },
  },
  {
    // 70년대 인화: 파랑 채널이 눌려 밝은 곳이 누렇고 그림자가 푸른 갈색
    id: 'vin-70s',
    group: 'vintage',
    name: { ko: '70년대', en: 'Seventies' },
    desc: { ko: '갈색과 겨자색이 도는 옛 인화', en: 'Brown and mustard tones of old prints' },
    patch: {
      wb: { temp: 12, tint: 6 },
      light: { contrast: 6, highlights: -14, shadows: 6 },
      presence: { clarity: -4, vibrance: 6, saturation: -6 },
      curve: {
        r: [
          [0, 0.03],
          [0.5, 0.53],
          [1, 1],
        ],
        g: [
          [0, 0.01],
          [0.5, 0.5],
          [1, 0.97],
        ],
        b: [
          [0, 0.09],
          [0.5, 0.46],
          [1, 0.86],
        ],
      },
      hsl: {
        hue: bands({ yellow: -6, green: -16, blue: -10 }),
        sat: bands({ orange: 10, yellow: 8, green: -8, aqua: -14, blue: -22 }),
      },
      grading: { midtones: wheel(32, 10), highlights: wheel(48, 8) },
      effects: { ...grain(24, 34, 60), ...vignette(-16, 45, 65), halation: 8 },
    },
  },
  {
    // 즉석 사진: 옅은 대비 · 청록 그림자 · 크림색 밝은 곳 · 부드러운 결
    id: 'vin-instant',
    group: 'vintage',
    name: { ko: '즉석 사진', en: 'Instant Photo' },
    desc: { ko: '부드럽고 그림자에 청록이 돌아요', en: 'Soft, with cyan-tinted shadows' },
    patch: {
      wb: { temp: 2, tint: -3 },
      light: { exposure: 0.15, contrast: -10, highlights: -20, shadows: 10 },
      presence: { texture: -12, clarity: -8, saturation: -10 },
      curve: {
        rgb: [
          [0, 0],
          [0.5, 0.52],
          [1, 0.96],
        ],
      },
      hsl: {
        hue: bands({ green: 8, blue: -12 }),
        sat: bands({ red: 6, green: -10, blue: -18 }),
        lum: bands({ blue: 6 }),
      },
      grading: { shadows: wheel(175, 16), midtones: wheel(60, 4), highlights: wheel(50, 14), balance: -5 },
      effects: { ...grain(8, 30, 40), ...vignette(-10, 55, 80), fade: 18, glow: 10 },
    },
  },
  {
    // 오래된 앨범: 색이 거의 빠지고 갈색이 덮인다
    id: 'vin-album',
    group: 'vintage',
    name: { ko: '오래된 앨범', en: 'Old Album' },
    desc: { ko: '색이 거의 빠지고 갈색이 덮여요', en: 'Nearly colorless under a brown cast' },
    patch: {
      wb: { temp: 6 },
      light: { contrast: -6, highlights: -10, blacks: 6 },
      presence: { clarity: -6, vibrance: -10, saturation: -58 },
      grading: { shadows: wheel(25, 10), highlights: wheel(45, 10), global: wheel(34, 22) },
      effects: { ...grain(20, 36, 65), ...vignette(-22, 40, 70), fade: 20 },
    },
  },
  {
    // 장난감 카메라: 짙은 네 귀 · 과한 색 · 살짝 어긋난 채널
    id: 'vin-toy',
    group: 'vintage',
    name: { ko: '장난감 카메라', en: 'Toy Camera' },
    desc: { ko: '네 귀가 어둡고 색이 진해요', en: 'Dark corners and loud color' },
    patch: {
      wb: { temp: 6, tint: 4 },
      light: { contrast: 26, highlights: 4, shadows: -6, blacks: -10 },
      presence: { clarity: 6, vibrance: 24, saturation: 10 },
      curve: {
        r: [
          [0, 0],
          [0.3, 0.26],
          [0.7, 0.76],
          [1, 1],
        ],
        g: [
          [0, 0],
          [0.5, 0.52],
          [1, 1],
        ],
        b: [
          [0, 0.06],
          [0.5, 0.5],
          [1, 0.92],
        ],
      },
      hsl: { sat: bands({ red: 10, blue: 10 }) },
      grading: { shadows: wheel(240, 10), highlights: wheel(60, 8) },
      effects: { ...grain(14, 30, 55), ...vignette(-46, 35, 55, 20), glow: 6 },
    },
  },
]
