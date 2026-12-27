// 시네마 — 그림자와 밝은 곳의 색을 가르는 컬러 그레이딩
// 값 = 세기 100 에서 편집값에 더할 양. blending 은 기본 50 에 더할 값
import type { Look } from '../../core/types'
import { bands, grain, vignette, wheel } from '../define'

export const CINEMA: Look[] = [
  {
    // 보색 두 색으로 모으기: 피부는 주황, 나머지는 청록
    id: 'cine-tealorange',
    group: 'cinema',
    name: { ko: '청록과 주황', en: 'Teal & Orange' },
    desc: { ko: '그림자는 청록, 피부는 주황', en: 'Teal shadows against orange skin' },
    patch: {
      light: { contrast: 12, highlights: -8, shadows: 4 },
      presence: { vibrance: 6 },
      curve: {
        rgb: [
          [0, 0],
          [0.25, 0.22],
          [0.5, 0.5],
          [0.75, 0.78],
          [1, 1],
        ],
      },
      hsl: {
        hue: bands({ red: 8, yellow: -14, green: 20, aqua: 6, blue: -18, purple: -20 }),
        sat: bands({ orange: 12, yellow: -10, green: -20, aqua: 10, blue: 4, purple: -20, magenta: -20 }),
        lum: bands({ orange: 6, aqua: -6, blue: -8 }),
      },
      grading: { shadows: wheel(192, 22), midtones: wheel(30, 5), highlights: wheel(36, 16), blending: 10 },
      effects: { ...vignette(-10) },
    },
  },
  {
    // 은을 남기는 현상: 색이 빠지고 대비가 거칠다
    id: 'cine-bleach',
    group: 'cinema',
    name: { ko: '블리치 바이패스', en: 'Bleach Bypass' },
    desc: { ko: '색이 빠지고 대비가 거칠어요', en: 'Drained color, harsh contrast' },
    patch: {
      wb: { temp: -3 },
      light: { contrast: 32, highlights: 6, shadows: -6, whites: 8, blacks: -12 },
      presence: { texture: 8, clarity: 16, saturation: -38 },
      grading: { shadows: wheel(200, 6), highlights: wheel(55, 4) },
      effects: { ...grain(22, 30, 60), ...vignette(-8) },
    },
  },
  {
    // 어둡게 가라앉히고 그림자에 청록, 빨강만 남긴다
    id: 'cine-noir',
    group: 'cinema',
    name: { ko: '컬러 누아르', en: 'Color Noir' },
    desc: { ko: '어둡고 그림자에 청록이 깔려요', en: 'Low-key with green-teal shadows' },
    patch: {
      light: { exposure: -0.25, contrast: 22, highlights: -10, shadows: -14, blacks: -16 },
      presence: { clarity: 8, vibrance: -6, saturation: -24 },
      curve: {
        rgb: [
          [0, 0],
          [0.2, 0.14],
          [0.5, 0.48],
          [0.8, 0.82],
          [1, 1],
        ],
      },
      hsl: {
        sat: bands({ red: 12, orange: 4 }),
        lum: bands({ green: -10, blue: -14 }),
      },
      grading: { shadows: wheel(170, 18), midtones: wheel(160, 4), highlights: wheel(52, 10), balance: -15 },
      effects: { ...grain(14, 28, 55), ...vignette(-32, 40, 60) },
    },
  },
  {
    // 큰 화면용: 강한 대비 · 또렷함 · 강철빛 그림자와 금빛 밝은 곳
    id: 'cine-blockbuster',
    group: 'cinema',
    name: { ko: '블록버스터', en: 'Blockbuster' },
    desc: { ko: '강한 대비와 강철빛 그림자', en: 'Hard contrast with steel-blue shadows' },
    patch: {
      light: { contrast: 24, highlights: -14, shadows: 10, whites: 8, blacks: -14 },
      presence: { texture: 6, clarity: 18, dehaze: 10, vibrance: 10, saturation: -8 },
      hsl: {
        hue: bands({ aqua: 10 }),
        sat: bands({ orange: 14, yellow: -8, green: -14, blue: 6 }),
        lum: bands({ orange: 4, blue: -12 }),
      },
      grading: { shadows: wheel(222, 20), highlights: wheel(46, 18), blending: 20, balance: 5 },
      detail: { sharpen: 15 },
      effects: { ...vignette(-16, 45, 60) },
    },
  },
  {
    // 영화용 네거티브: 낮은 대비 · 낮은 채도 · 긴 어깨
    id: 'cine-quiet',
    group: 'cinema',
    name: { ko: '잔잔한 영화', en: 'Quiet Cinema' },
    desc: { ko: '대비와 색을 낮춘 차분한 화면', en: 'Low contrast, restrained color' },
    patch: {
      light: { contrast: -14, highlights: -22, shadows: 16, whites: -6, blacks: 4 },
      presence: { clarity: -4, vibrance: 4, saturation: -14 },
      curve: {
        rgb: [
          [0, 0],
          [0.1, 0.1],
          [0.5, 0.51],
          [0.8, 0.79],
          [1, 0.95],
        ],
      },
      hsl: {
        hue: bands({ green: 6 }),
        sat: bands({ red: -6, green: -10 }),
      },
      grading: { shadows: wheel(188, 14), midtones: wheel(150, 3), highlights: wheel(60, 5) },
      effects: { ...grain(10, 22, 45) },
    },
  },
  {
    // 사막 서사: 화면 전체 호박색, 하늘은 청록으로
    id: 'cine-badlands',
    group: 'cinema',
    name: { ko: '황야', en: 'Badlands' },
    desc: { ko: '화면 가득 호박색, 하늘은 청록', en: 'Amber haze under a teal sky' },
    patch: {
      wb: { temp: 16, tint: 6 },
      light: { contrast: 18, highlights: -10, blacks: -8 },
      presence: { clarity: 12, dehaze: 6, vibrance: 8 },
      hsl: {
        hue: bands({ red: 6, yellow: -18, green: -22, blue: -14 }),
        sat: bands({ orange: 16, yellow: 6, green: -24, aqua: 10, blue: -18, purple: -30, magenta: -20 }),
        lum: bands({ orange: 4, blue: -10 }),
      },
      grading: { shadows: wheel(20, 8), highlights: wheel(50, 14), global: wheel(36, 12), blending: 15 },
      effects: { ...grain(12, 28, 50), ...vignette(-14) },
    },
  },
]
