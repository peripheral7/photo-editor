// 화면(감마) 단계 — 대비 · 화이트 · 블랙 · 곡선
import { BLACKS_RANGE, CONTRAST_CHANNEL_MIX, CONTRAST_STOPS, CURVE_SIZE, PIVOT, WHITES_DOWN, WHITES_RANGE } from '../tuning'
import { f } from './common'

export const DISPLAY = /* glsl */ `
// 중간 회색을 고정한 S 곡선. s = 중간 기울기, 끝 기울기 = 1/s (끝이 뭉개지지 않는다)
vec3 contrastCurve(vec3 x, float s) {
  const float P = ${f(PIVOT)};
  vec3 lo = min(x / P, 1.0);
  vec3 hi = min((1.0 - x) / (1.0 - P), 1.0);
  vec3 a = P * lo / (s + (1.0 - s) * lo);
  vec3 b = 1.0 - (1.0 - P) * hi / (s + (1.0 - s) * hi);
  return mix(a, b, step(P, x));
}

vec3 displayStage(vec3 v, float contrast) {
  if (contrast != 0.0) {
    float s = exp2(contrast * ${f(CONTRAST_STOPS)});
    vec3 pc = contrastCurve(v, s);
    float y = luma(v);
    float yc = contrastCurve(vec3(y), s).x;
    vec3 rc = y > 1e-5 ? v * (yc / y) : pc;
    v = mix(rc, pc, ${f(CONTRAST_CHANNEL_MIX)});
  }
  if (uWhites != 0.0) v += uWhites * (uWhites > 0.0 ? ${f(WHITES_RANGE)} : ${f(WHITES_DOWN)}) * v * v;
  if (uBlacks != 0.0) v += uBlacks * ${f(BLACKS_RANGE)} * (1.0 - v) * (1.0 - v);
  v = clamp(v, 0.0, 1.0);
  if (uCurveOn > 0.5) {
    // 표에는 「항등과의 차이」가 들어 있다
    vec3 q = v * ${f((CURVE_SIZE - 1) / CURVE_SIZE)} + ${f(0.5 / CURVE_SIZE)};
    v += vec3(textureLod(uCurve, vec2(q.r, 0.5), 0.0).r, textureLod(uCurve, vec2(q.g, 0.5), 0.0).g, textureLod(uCurve, vec2(q.b, 0.5), 0.0).b);
    v = clamp(v, 0.0, 1.0);
  }
  return v;
}
`
