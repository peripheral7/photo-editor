// 색 단계 — 색상별(HSL 8칸) · 생동감 · 채도 · 흑백 믹서 · 색 보정 3구간 · 3D LUT · 페이드
import {
  CHROMA_FULL,
  CHROMA_FULL_LUM,
  FADE_LIFT,
  GRADE_LUM,
  HSL_LUM_EV,
  MONO_EV,
  SAT_GAIN,
  SKIN_HUE,
  SKIN_PROTECT,
  SKIN_WIDTH,
  VIB_CMAX,
  VIB_GAIN,
  VIB_NEG_HIGH,
  VIB_NEG_LOW,
} from '../tuning'
import { f } from './common'

export const COLOR = /* glsl */ `
// HSV 색상(0..1) — 색상 표를 찾는 열쇠
float hueOf(vec3 v) {
  float mx = max3(v);
  float d = mx - min3(v);
  if (d < 1e-5) return 0.0;
  float h = mx == v.r ? (v.g - v.b) / d : (mx == v.g ? 2.0 + (v.b - v.r) / d : 4.0 + (v.r - v.g) / d);
  return fract(h / 6.0);
}

// v = 감마 RGB. sat = 채도(−1..1, 부분 보정 포함)
vec3 colorStage(vec3 v, float sat) {
  float gy = luma(v);
  float hue = hueOf(v);
  // r 색상 이동(바퀴) g 채도 b 밝기 a 흑백 믹서
  vec4 band = textureLod(uHueLut, vec2(hue, 0.5), 0.0);
  vec3 lab = rgb2oklab(srgbDecode(v));
  float C = length(lab.yz);
  // 무채색은 색상이 뜻이 없다 — 채도만큼만 적용
  float cw = smoothstep(0.0, ${f(CHROMA_FULL)}, C);
  float cwl = smoothstep(0.0, ${f(CHROMA_FULL_LUM)}, C);

  float ang = band.r * cw * TAU;
  float cs = cos(ang);
  float sn = sin(ang);
  lab.yz = vec2(cs * lab.y - sn * lab.z, sn * lab.y + cs * lab.z);

  float k = max(1.0 + band.g * cw, 0.0);
  if (uVibrance > 0.0) {
    // 이미 진한 색 · 피부색은 덜
    float dh = abs(hue - ${f(SKIN_HUE)});
    dh = min(dh, 1.0 - dh) / ${f(SKIN_WIDTH)};
    float skin = exp(-dh * dh) * (1.0 - smoothstep(0.13, 0.21, C));
    float room = 1.0 - smoothstep(0.0, ${f(VIB_CMAX)}, C * k);
    k *= 1.0 + uVibrance * ${f(VIB_GAIN)} * room * (1.0 - ${f(SKIN_PROTECT)} * skin);
  } else if (uVibrance < 0.0) {
    k *= 1.0 + uVibrance * mix(${f(VIB_NEG_LOW)}, ${f(VIB_NEG_HIGH)}, smoothstep(0.0, ${f(VIB_CMAX)}, C));
  }
  k *= max(1.0 + sat * (sat > 0.0 ? ${f(SAT_GAIN)} : 1.0), 0.0);
  lab.yz *= k;

  // 색상별 밝기: Lab 전체를 곱하면 선형 RGB 에 같은 배율(색도 유지)
  lab *= exp2(band.b * cwl * ${f(HSL_LUM_EV / 3)});

  if (uMono > 0.0) {
    float lm = lab.x * exp2(band.a * cwl * ${f(MONO_EV / 3)});
    lab = mix(lab, vec3(lm, 0.0, 0.0), uMono);
  }

  float lum = 0.0;
  if (uGradeOn > 0.5) {
    // uGradeRange: 그림자 구간 끝(lo, hi) · 중간 구간 좁기 · 균형 지수
    float yb = pow(clamp(gy, 0.0, 1.0), uGradeRange.w);
    float ws = 1.0 - smoothstep(uGradeRange.x, uGradeRange.y, yb);
    float wh = smoothstep(1.0 - uGradeRange.y, 1.0 - uGradeRange.x, yb);
    float wm = pow(clamp(4.0 * yb * (1.0 - yb), 0.0, 1.0), uGradeRange.z);
    lab.yz += ws * uGradeS.xy + wm * uGradeM.xy + wh * uGradeH.xy + uGradeG.xy;
    lum = (ws * uGradeS.z + wm * uGradeM.z + wh * uGradeH.z + uGradeG.z) * ${f(GRADE_LUM)};
  }

  vec3 lin = intoGamut(oklab2rgb(lab));
  return clamp(srgbEncode(lin) + lum, 0.0, 1.0);
}

`

export const FADE = /* glsl */ `
vec3 fade(vec3 v, float amount) {
  vec3 r = 1.0 - v;
  return v + amount * ${f(FADE_LIFT)} * r * r * r;
}
`

export const LUT3D = /* glsl */ `
vec3 applyLut(vec3 v) {
  vec3 q = v * uLutScale.x + uLutScale.y;
  return mix(v, clamp(textureLod(uLut3d, q, 0.0).rgb, 0.0, 1.0), uLutStrength);
}
`
