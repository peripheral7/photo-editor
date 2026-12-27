// 마무리 — 비네팅 · 번짐 더하기 · 필름 그레인 · 디더
import { DITHER, GLOW_GAIN, GRAIN_AMOUNT, GRAIN_COLOR_GAIN, GRAIN_COLOR_MIX, HALATION_GAIN, VIGNETTE_EV, VIGNETTE_UP } from '../tuning'
import { f } from './common'

export const VIGNETTE_GRAIN = /* glsl */ `
// uVignette: 양(−1..1) 중간점 둥글기(−1..1) 부드러움. 자른 뒤 틀 기준
float vignetteMask(vec2 ouv) {
  vec2 q = abs(ouv - 0.5) * 2.0;
  float asp = uOutSizePx.x / uOutSizePx.y;
  float r = uVignette.z;
  float d;
  if (r >= 0.0) {
    // 원 쪽으로: 긴 변을 늘려 화소 거리로
    vec2 circ = q * vec2(sqrt(asp), 1.0 / sqrt(asp));
    d = length(mix(q, circ, r));
  } else {
    // 네모 쪽으로
    float n = mix(2.0, 8.0, -r);
    d = pow(pow(q.x, n) + pow(q.y, n), 1.0 / n);
  }
  float mid = mix(0.3, 1.35, uVignette.y);
  float fw = mix(0.03, 0.8, uVignette.w);
  return smoothstep(mid - fw, mid + fw, d);
}

vec3 vignette(vec3 lin, vec2 ouv) {
  float t = vignetteMask(ouv);
  if (uVignette.x < 0.0) return lin * exp2(uVignette.x * ${f(VIGNETTE_EV)} * t);
  // 밝게: 노출을 올리되 흰색에서 부드럽게 멈춘다
  return 1.0 - pow(1.0 - clamp(lin, 0.0, 1.0), vec3(exp2(uVignette.x * ${f(VIGNETTE_UP)} * t)));
}

vec2 grainGrad(ivec2 c) {
  uint h = hashU(uvec2(c));
  return vec2(float(h & 0xFFFFu), float(h >> 16)) / 32767.5 - 1.0;
}
// 경사 노이즈 — 칸 크기만 한 덩어리
float grainNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 t = p - i;
  vec2 u = t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
  ivec2 c = ivec2(i);
  float a = dot(grainGrad(c), t);
  float b = dot(grainGrad(c + ivec2(1, 0)), t - vec2(1.0, 0.0));
  float d = dot(grainGrad(c + ivec2(0, 1)), t - vec2(0.0, 1.0));
  float e = dot(grainGrad(c + ivec2(1, 1)), t - vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(d, e, u.x), u.y);
}
// px = 그리는 화소 좌표, cell = 알갱이 한 칸의 화소 수. 한 칸이 2화소보다 작으면(축소 화면) 평균되어 약해진다
float grainOctave(vec2 px, float cell, vec2 seed) {
  float k = min(cell * 0.5, 1.0);
  return grainNoise(px / max(cell, 2.0) + seed) * k;
}
// 알갱이 한 겹. off = 겹마다 다른 자리(0 이면 흑백 알갱이)
float grainField(vec2 px, float cell, float rough, vec2 off) {
  float g = grainOctave(px, cell, off)
    + mix(0.75, 0.45, rough) * grainOctave(px, cell * 0.43, off + vec2(31.7, 11.3))
    + rough * 1.1 * grainOctave(px, cell * 2.3, off + vec2(97.3, 53.9));
  // 거칠수록 알갱이가 뭉친다
  return g * (1.0 + rough * 1.2 * grainOctave(px, cell * 3.7, off + vec2(7.1, 61.7)));
}
// 색 알갱이 몫 0..1(흑백 사진에서는 0)
uniform float uGrainColor;
// uGrain: 양 · 알갱이 칸(화소) · 거칠기
vec3 grain(vec3 v, vec2 px) {
  float cell = uGrain.y;
  float rough = uGrain.z;
  vec3 g = vec3(grainField(px, cell, rough, vec2(0.0)));
  if (uGrainColor > 0.0) {
    // 채널마다 다른 알갱이. 같이 움직이는 몫을 남겨 색 얼룩만 되지 않게
    vec3 c = vec3(
      grainField(px, cell, rough, vec2(173.3, 41.9)),
      grainField(px, cell, rough, vec2(59.1, 211.7)),
      grainField(px, cell, rough, vec2(127.9, 149.3)));
    g = mix(g, mix(g, c, ${f(GRAIN_COLOR_MIX)}) * ${f(GRAIN_COLOR_GAIN)}, uGrainColor);
  }
  // 중간톤에서 가장 강하게
  float y = luma(v);
  float w = 0.22 + 0.78 * pow(clamp(4.0 * y * (1.0 - y), 0.0, 1.0), 0.65);
  return v + g * uGrain.x * ${f(GRAIN_AMOUNT)} * w;
}
`

export const BLOOM_ADD = /* glsl */ `
// uBloom: rgb 글로우, a 할레이션. 스크린 합성이라 흰색을 넘지 않는다
vec3 addBloom(vec3 lin, vec2 ouv) {
  vec4 b = textureLod(uBloom, ouv, 0.0);
  vec3 add = b.rgb * (uBloomAmt.x * ${f(GLOW_GAIN)}) + vec3(1.0, 0.27, 0.07) * (b.a * uBloomAmt.y * ${f(HALATION_GAIN)});
  return 1.0 - (1.0 - clamp(lin, 0.0, 1.0)) * (1.0 - clamp(add, 0.0, 1.0));
}
`

export const DITHER_GLSL = /* glsl */ `
// 띠 방지: 반올림 전 ±0.5칸 안쪽 고른 노이즈(정수 값은 그대로 남는다)
vec3 dither(vec3 v, ivec2 p) {
  return v + (hash01(uvec2(p)) - 0.5) * ${f(DITHER / 255)};
}
`
