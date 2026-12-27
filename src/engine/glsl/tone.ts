// 선형 빛 단계 — 기본 톤(RAW 표준 · 눌러 담기) · 하이라이트/섀도 · 디헤이즈 · 명료도/잔결
import { BASE_CURVE_GLSL } from '../../core/color'
import {
  CLARITY_DOWN,
  CLARITY_LIMIT,
  CLARITY_UP,
  CLIP_KNEE,
  DEHAZE_LIFT,
  DEHAZE_OMEGA,
  DEHAZE_SKY,
  DEHAZE_T_MIN,
  HAZE_ADD,
  HL_DOWN,
  HL_SOFT,
  HL_START,
  HL_TOP_KEEP,
  HL_TOP_START,
  HL_UP,
  NONE_WHITE,
  NORM_MAX_MIX,
  SCENE_C,
  SCENE_M,
  SH_DOWN,
  SH_SOFT,
  SH_START,
  SH_UP,
  TEXTURE_DOWN,
  TEXTURE_EDGE,
  TEXTURE_LIMIT,
  TEXTURE_UP,
  WHITE_DESAT,
  WHITE_DESAT_START,
} from '../tuning'
import { f } from './common'

/** 가정한 흰색에서의 sceneRaw 값 */
const NONE_TOP = 1 / (1 + (SCENE_M / NONE_WHITE) ** SCENE_C)

export const TONE_BASE = /* glsl */ `
${BASE_CURVE_GLSL}

// 톤 기준 밝기 — 밝기 비율을 지켜 색이 바래지 않게, 채널 넘침은 줄이게
float toneNorm(vec3 c) { return mix(luma(c), max3(c), ${f(NORM_MAX_MIX)}); }

// 무릎 아래는 그대로, [무릎, peak] 를 [무릎, 1] 로 눌러 담는다. peak <= 1 이면 그대로
float softClip(float x, float peak) {
  const float K = ${f(CLIP_KNEE)};
  if (peak <= 1.0 || x <= K) return x;
  float s = (peak - K) / (1.0 - K);
  float t = (x - K) / (peak - K);
  return K + (1.0 - K) * (s * t) / (1.0 + (s - 1.0) * t);
}

// 지역 톤 없이 기본 톤만: 장면 선형 c → 화면 선형(0..1)
vec3 toneBase(vec3 c, float peak) {
  if (uBase == 0) {
    if (peak > 1.0) {
      float n = toneNorm(c);
      if (n > ${f(CLIP_KNEE)}) c *= softClip(n, peak) / n;
    }
    return c;
  }
  float n = toneNorm(c);
  float d = baseCurve(n, uWhite);
  c = n > 1e-7 ? c * (d / n) : vec3(0.0);
  // 흰색에 닿는 곳은 무채색으로(넘친 채널의 색 틀어짐 가리기)
  return mix(c, vec3(d), ${f(WHITE_DESAT)} * smoothstep(${f(WHITE_DESAT_START)}, 1.0, d));
}
`

export const TONE = /* glsl */ `
// 화면 값(0..1) ↔ 장면 값: sRGB 원본도 RAW 처럼 장면 스톱으로 하이라이트 · 섀도를 다루려고
float sceneRaw(float x) { return x <= 0.0 ? 0.0 : 1.0 / (1.0 + pow(${f(SCENE_M)} / x, ${f(SCENE_C)})); }
float sceneRawInv(float y) {
  y = clamp(y, 0.0, 0.99995);
  return y <= 0.0 ? 0.0 : ${f(SCENE_M)} * pow(y / (1.0 - y), ${f(1 / SCENE_C)});
}
float dispToScene(float y) { return sceneRawInv(y * ${f(NONE_TOP)}); }
float sceneToDisp(float x) { return sceneRaw(x) * ${f(1 / NONE_TOP)}; }

// 주변 밝기(중간 회색 기준 스톱) → 더할 노출(스톱). 주변 밝기의 순서가 뒤집히지 않는 기울기만 쓴다
// top = 주변이 흰색 수준에 얼마나 닿았나(0..1) — 날아간 곳은 덜 눌러 회색 덩어리가 되지 않게
float hsDelta(float L, float hl, float sh, float top) {
  float d = 0.0;
  if (hl != 0.0) {
    float r = max(L - ${f(HL_START)}, 0.0);
    d += hl * (hl < 0.0 ? ${f(HL_DOWN)} * (1.0 - ${f(HL_TOP_KEEP)} * top) : ${f(HL_UP)}) * r * r / (r + ${f(HL_SOFT)});
  }
  if (sh != 0.0) {
    float r = max(${f(SH_START)} - L, 0.0);
    d += sh * (sh > 0.0 ? ${f(SH_UP)} : ${f(SH_DOWN)}) * r * r / (r * r + ${f(SH_SOFT * SH_SOFT)});
  }
  return d;
}

// 안개 걷기(어두운 채널) · 음수는 안개 더하기. yg = 주변 밝기도 같이 옮긴다
vec3 dehaze(vec3 c, inout float yg, float amount, float dark, vec3 air) {
  float ya = luma(air);
  if (amount > 0.0) {
    // 대기광에 가까운 곳(하늘)은 덜 걷는다 — 띠 · 노이즈가 커지지 않게
    dark *= 1.0 - ${f(DEHAZE_SKY)} * smoothstep(0.7, 1.0, dark);
    float t = max(1.0 - amount * ${f(DEHAZE_OMEGA)} * dark, ${f(DEHAZE_T_MIN)});
    float lift = exp2(amount * ${f(DEHAZE_LIFT)} * dark);
    c = max((c - air * (1.0 - t)) / t, 0.0) * lift;
    yg = max((yg - ya * (1.0 - t)) / t, EPS) * lift;
  } else {
    float k = -amount * ${f(HAZE_ADD)} * (0.35 + 0.65 * dark);
    c = mix(c, air, k);
    yg = mix(yg, ya, k);
  }
  return c;
}

// 작은 차이는 그대로, lim 을 넘는 센 경계는 줄여 테가 안 생기게
float softLimit(float d, float lim) { float r = d / lim; return d / (1.0 + r * r); }

// 잔결: 화소와 잔결 판의 차이(로그). 밝기가 비슷한 이웃만 모아 센 경계 옆에 테가 안 생기게
float textureDetail(vec2 suv, float yRaw, vec3 gA) {
  const float E = 0.002;
  float l0 = log2(yRaw + E);
  float lc = log2(luma(gA) + E);
  float acc = lc;
  float wsum = 1.0;
  float span = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(float(i == 0) - float(i == 1), float(i == 2) - float(i == 3)) * uGuideATexel * 2.0;
    float la = log2(luma(max(textureLod(uGuideA, suv + o, 0.0).rgb, 0.0)) * uGuideAScale + E);
    float d = la - l0;
    float w = exp(-d * d * 2.0);
    acc += w * la;
    wsum += w;
    span = max(span, abs(la - lc));
  }
  float r = span / ${f(TEXTURE_EDGE)};
  return softLimit(l0 - acc / wsum, ${f(TEXTURE_LIMIT)}) / (1.0 + r * r);
}

// 명료도(중간 크기 대비) · 잔결(작은 결) — 곱으로 올려 색이 안 변하게, 중간톤에서만
vec3 localContrast(vec3 c, float clarity, float dClar, float texture_, float dTex) {
  float e = 0.0;
  if (clarity != 0.0) e += clarity * (clarity > 0.0 ? ${f(CLARITY_UP)} : ${f(CLARITY_DOWN)}) * softLimit(dClar, ${f(CLARITY_LIMIT)});
  if (texture_ != 0.0) e += texture_ * (texture_ > 0.0 ? ${f(TEXTURE_UP)} : ${f(TEXTURE_DOWN)}) * dTex;
  if (e == 0.0) return c;
  float p = sqrt(clamp(luma(c), 0.0, 1.0));
  float m = 1.0 - pow(abs(2.0 * p - 1.0), 3.0);
  return c * exp2(e * m);
}

// 기본 톤까지: 장면 선형 c → 화면 선형(0..1)
vec3 toneStage(vec3 c, float yg, float peak, float hl, float sh) {
  bool hs = hl != 0.0 || sh != 0.0;
  if (uBase == 0) {
    if (peak > 1.0) {
      float n = toneNorm(c);
      if (n > ${f(CLIP_KNEE)}) c *= softClip(n, peak) / n;
      yg = softClip(yg, peak);
    }
    if (hs) {
      float n = toneNorm(c);
      if (n > 1e-7) c *= dispToScene(min(n, 1.0)) / n;
      float sg = max(dispToScene(clamp(yg, 0.0, 1.0)), EPS);
      c *= exp2(hsDelta(log2(sg / 0.18), hl, sh, smoothstep(${f(NONE_WHITE * HL_TOP_START)}, ${f(NONE_WHITE)}, sg)));
      n = toneNorm(c);
      if (n > 1e-7) c *= sceneToDisp(n) / n;
    }
  } else {
    if (hs) c *= exp2(hsDelta(log2(max(yg, EPS) / 0.18), hl, sh, smoothstep(uWhite * ${f(HL_TOP_START)}, uWhite, yg)));
    return toneBase(c, peak);
  }
  return c;
}
`
