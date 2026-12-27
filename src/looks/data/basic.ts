// 기본 — 슬라이더 몇 개로 끝나는 가벼운 손질
// 값 = 세기 100 에서 편집값에 더할 양. blending 은 기본 50 에 더할 값
import type { Look } from '../../core/types'
import { wheel } from '../define'

export const BASIC: Look[] = [
  {
    id: 'basic-natural',
    group: 'basic',
    name: { ko: '자연스럽게', en: 'Natural' },
    desc: { ko: '밝은 곳을 살짝 누르고 색을 조금 살려요', en: 'Gentle tone balance with a touch of color' },
    patch: {
      light: { contrast: 8, highlights: -14, shadows: 14, whites: 4 },
      presence: { vibrance: 14 },
    },
  },
  {
    id: 'basic-vivid',
    group: 'basic',
    name: { ko: '선명하게', en: 'Vivid' },
    desc: { ko: '대비와 색이 또렷해요', en: 'Punchier contrast and color' },
    patch: {
      light: { contrast: 14, whites: 4, blacks: -6 },
      presence: { clarity: 8, vibrance: 26, saturation: 6 },
    },
  },
  {
    id: 'basic-clear',
    group: 'basic',
    name: { ko: '맑게', en: 'Clear' },
    desc: { ko: '그림자를 열고 뿌연 느낌을 걷어요', en: 'Opens shadows and clears haze' },
    patch: {
      wb: { temp: -2 },
      light: { exposure: 0.15, highlights: -18, shadows: 22, whites: 10 },
      presence: { clarity: 4, dehaze: 10, vibrance: 10 },
    },
  },
  {
    id: 'basic-warm',
    group: 'basic',
    name: { ko: '따뜻하게', en: 'Warm' },
    desc: { ko: '햇살 같은 따뜻한 색', en: 'Sunlit warmth' },
    patch: {
      wb: { temp: 14, tint: 3 },
      light: { contrast: 4 },
      presence: { vibrance: 6 },
      grading: { shadows: wheel(28, 5), highlights: wheel(42, 10) },
    },
  },
  {
    id: 'basic-cool',
    group: 'basic',
    name: { ko: '시원하게', en: 'Cool' },
    desc: { ko: '푸르고 깨끗한 색', en: 'Clean, cooler color' },
    patch: {
      wb: { temp: -14, tint: -2 },
      light: { contrast: 4, whites: 4 },
      presence: { vibrance: 4 },
      grading: { shadows: wheel(215, 10), highlights: wheel(195, 5) },
    },
  },
]
