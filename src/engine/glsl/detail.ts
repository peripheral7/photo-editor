// 세부 — 노이즈 줄이기(밝기 · 색) · 선명. 원본 이웃 화소를 읽는다(100% 에서 정확, 축소 화면에서는 밉이 평균해 준다)
import { COLOR_BLOTCH_EDGE, COLOR_BLOTCH_GROW, COLOR_BLOTCH_LUMA, COLOR_BLOTCH_MIX, COLOR_BLOTCH_REACH, COLOR_BLOTCH_SIGMA, COLOR_EDGE_SIGMA, COLOR_NOISE_SIGMA, NOISE_SIGMA, SHARPEN_GAIN, SHARPEN_MASK } from '../tuning'
import { f } from './common'

export const DETAIL = /* glsl */ `
vec3 srcAt(vec2 uv, float lod) { return max(textureLod(uSrc, uv, lod).rgb, 0.0) * uSrcScale; }

// 노이즈가 밝기에 덜 매이는 영역(제곱근)에서 본다
vec3 toRoot(vec3 c) { return sqrt(c * uBaseGain); }

// raw = 가운데 화소(선형), gA = 잔결 판(넓게 흐린 색)
vec3 applyDetail(vec3 raw, vec2 uv, vec3 gA) {
  vec3 e0 = toRoot(raw);
  float y0 = luma(e0);
  vec3 e = e0;
  float y = y0;

  if (uNoise.x > 0.0 || uNoise.y > 0.0) {
    // 경계를 지키는 평균: 반경 2 다이아몬드 12칸
    vec2 st = uSrcTexel * (1.0 + 1.2 * max(uNoise.x, uNoise.y));
    float sl = ${f(NOISE_SIGMA)} * uNoise.x + 1e-4;
    float sc = ${f(COLOR_NOISE_SIGMA)} * uNoise.y + 1e-4;
    float kl = 0.5 / (sl * sl);
    float kc = 0.5 / (sc * sc);
    // 색 차이가 큰 이웃(색 경계)은 섞지 않는다
    float scc = 0.03 + ${f(COLOR_EDGE_SIGMA)} * uNoise.y;
    float kcc = 0.5 / (scc * scc);
    float wl = 1.0;
    float wc = 1.0;
    float accY = y0;
    vec3 c0 = e0 - y0;
    vec3 accC = c0;
    for (int i = 0; i < 12; i++) {
      vec2 o = i < 4 ? vec2(float(i == 0) - float(i == 1), float(i == 2) - float(i == 3))
        : (i < 8 ? vec2(i < 6 ? 1.0 : -1.0, (i & 1) == 0 ? 1.0 : -1.0)
        : 2.0 * vec2(float(i == 8) - float(i == 9), float(i == 10) - float(i == 11)));
      vec3 en = toRoot(srcAt(uv + o * st, uLod));
      float yn = luma(en);
      float dy = yn - y0;
      vec3 dc = (en - yn) - c0;
      float ws = exp(-0.35 * dot(o, o));
      float a = ws * exp(-dy * dy * kl);
      float b = ws * exp(-dy * dy * kc - dot(dc, dc) * kcc);
      accY += a * yn;
      wl += a;
      accC += b * (en - yn);
      wc += b;
    }
    vec3 chroma = accC / wc;
    if (uNoise.y > 0.0 && uUseGuideA > 0.5) {
      // 넓은 색 얼룩은 잔결 판의 색으로(밝기 · 색이 비슷한 곳만)
      vec3 ea = toRoot(gA);
      float ya = luma(ea);
      vec3 ca = ea - ya;
      // 판 안의 색 경계: 둘레의 판 색이 가운데와 다르면 그 근처는 판 색을 쓰지 않는다(색 번짐 막기)
      float edge = 0.0;
      for (int i = 0; i < 4; i++) {
        vec2 o = vec2(float(i == 0) - float(i == 1), float(i == 2) - float(i == 3)) * uGuideATexel * ${f(COLOR_BLOTCH_REACH)};
        vec3 en = toRoot(max(textureLod(uGuideA, uv + o, 0.0).rgb, 0.0) * uGuideAScale);
        vec3 d = (en - luma(en)) - ca;
        edge = max(edge, dot(d, d));
      }
      float flat_ = exp(-edge * ${f(0.5 / (COLOR_BLOTCH_EDGE * COLOR_BLOTCH_EDGE))});
      // 센 노이즈일수록 화소 색이 판과 멀다 — 색 경계로 보는 문턱을 세기만큼 넓힌다
      float dy = ya - y0;
      vec3 dc = ca - chroma;
      float sb = ${f(COLOR_BLOTCH_SIGMA)} + ${f(COLOR_BLOTCH_GROW)} * uNoise.y;
      chroma = mix(chroma, ca, min(1.0, uNoise.y * ${f(COLOR_BLOTCH_MIX)}) * flat_ * exp(-dy * dy * kc * ${f(COLOR_BLOTCH_LUMA)} - dot(dc, dc) * 0.5 / (sb * sb)));
    }
    y = uNoise.x > 0.0 ? accY / wl : y0;
    e = max(y + mix(e0 - y0, chroma, step(1e-6, uNoise.y)), 0.0);
  }

  if (uSharpen.x > 0.0) {
    // 흐린 판과의 차이를 더한다(밝기만). 반경이 크면 한 단계 거친 밉에서
    float r = uSharpen.y;
    float lod = uLod + max(0.0, log2(r) - 0.3);
    vec2 st = uSrcTexel * r * 1.4142;
    float sum = 0.0;
    float lo = y0;
    float hi = y0;
    for (int i = 0; i < 8; i++) {
      vec2 o = i < 4 ? vec2(float(i == 0) - float(i == 1), float(i == 2) - float(i == 3))
        : 0.7071 * vec2(i < 6 ? 1.0 : -1.0, (i & 1) == 0 ? 1.0 : -1.0);
      float yn = luma(toRoot(srcAt(uv + o * st, lod)));
      sum += (i < 4 ? 2.0 : 1.0) * yn;
      lo = min(lo, yn);
      hi = max(hi, yn);
    }
    float blur = (4.0 * y0 + sum) / 16.0;
    float d = y0 - blur;
    // 가장자리만: 차이가 작은 평평한 곳(노이즈)은 건드리지 않는다
    float th = uSharpen.z * ${f(SHARPEN_MASK)};
    float m = uSharpen.z > 0.0 ? smoothstep(th * 0.4, th * 1.6, abs(d)) : 1.0;
    float ys = y + uSharpen.x * ${f(SHARPEN_GAIN)} * d * m;
    // 지나친 테(링) 막기
    float span = hi - lo;
    ys = clamp(ys, lo - span * 0.35, hi + span * 0.35);
    e *= y > 1e-5 ? max(ys, 0.0) / y : 1.0;
  }
  return e * e / uBaseGain;
}
`
