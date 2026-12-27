// 주 패스 조립 — 결과 화소마다 원본 좌표를 구해 모든 보정을 한 번에.
// 쓰지 않는 묶음(세부 · 부분 보정 · LUT · 번짐 · 지역 톤 · 색 · 비네팅/그레인)은 #define 으로 뺀 변형을 만든다.
import { GLOW_HI, GLOW_LO, HALATION_HI, HALATION_LO } from '../tuning'
import { COLOR, FADE, LUT3D } from './color'
import { COMMON, f, HEADER, OKLAB } from './common'
import { DETAIL } from './detail'
import { DISPLAY } from './display'
import { BLOOM_ADD, DITHER_GLSL, VIGNETTE_GRAIN } from './effects'
import { MASK } from './mask'
import { TONE, TONE_BASE } from './tone'

export const V_DETAIL = 1
export const V_LOCAL = 2
export const V_LUT = 4
export const V_BLOOM = 8
/** 길잡이 판을 쓰는 지역 톤(하이라이트 · 섀도 · 디헤이즈 · 명료도 · 잔결) */
export const V_TONE = 16
/** 색 단계(색상별 · 생동감 · 채도 · 흑백 · 색 보정) */
export const V_COLOR = 32
/** 비네팅 · 그레인 */
export const V_FX = 64
export const V_ALL = 127

const UNIFORMS = /* glsl */ `
uniform sampler2D uSrc;     // 원본(선형으로 읽힌다)
uniform sampler2D uSrcMip;  // 같은 원본, 밉 한 단계만 읽는 샘플러(노이즈 줄이기의 먼 이웃)
uniform sampler2D uGuideA;  // 잔결 판(1/4, 흐린 색)
uniform sampler2D uGuideT;  // 넓은 판 a b · 명료도 판 a b
uniform sampler2D uGuideH;  // 안개 판 a b
uniform sampler2D uCurve;
uniform sampler2D uHueLut;
uniform sampler3D uLut3d;
uniform sampler2D uBloom;

// 그릴 곳
uniform vec2 uTargetSize;   // 그리는 판 크기(화소)
uniform vec2 uPxOrigin;     // 판의 왼쪽 위가 결과 그림의 어디인가(그리는 화소)
uniform vec2 uOutSizePx;    // 결과 그림 크기(그리는 화소)
uniform float uFlipY;       // 화면 캔버스면 1
uniform mat3 uOutToSrc;
uniform mat3 uOutToOri;
uniform vec2 uOriSize;      // 방향 잡은 그림 크기(원본 화소)
uniform float uPxPerSrc;    // 원본 1화소 = 그리는 화소 몇 개
uniform float uLod;
uniform float uPersp;       // 원근 있음(사영 행렬)
uniform float uLodRaw;      // 0 에서 자르기 전의 uLod
uniform vec2 uSrcTexel;     // 원본 1화소의 uv
uniform float uPremul;
uniform int uOutMode;       // 0 결과, 1 번짐용 밝은 곳
uniform ivec2 uDitherOrigin;

// 원본 성격
uniform float uSrcScale;
uniform float uGuideAScale;
uniform vec2 uGuideATexel;
uniform float uBaseGain;    // 2^baseExposure
uniform float uWhite;
uniform int uBase;          // 0 none, 1 standard
uniform vec3 uAir;

// 보정값
uniform vec3 uGain;         // 화이트밸런스 × 2^노출
uniform float uHighlights;
uniform float uShadows;
uniform float uDehaze;
uniform float uClarity;
uniform float uTexture;
uniform float uContrast;
uniform float uWhites;
uniform float uBlacks;
uniform float uCurveOn;
uniform float uColorOn;
uniform float uVibrance;
uniform float uSaturation;
uniform float uMono;
uniform float uGradeOn;
uniform vec3 uGradeS;
uniform vec3 uGradeM;
uniform vec3 uGradeH;
uniform vec3 uGradeG;
uniform vec4 uGradeRange;
uniform float uLutStrength;
uniform vec2 uLutScale;
uniform float uFade;
uniform vec4 uVignette;
uniform vec3 uGrain;
uniform vec2 uBloomAmt;
uniform float uUseGuideT;
uniform float uUseGuideA;
uniform vec3 uSharpen;      // 양 · 반경 · 가장자리만
uniform vec2 uNoise;        // 밝기 · 색
uniform float uClipWarn;

float gLod;                // 이 화소의 밉 단계(원근이 없으면 uLod)
`

const MAIN = /* glsl */ `
out vec4 fragColor;

void main() {
  vec2 fc = gl_FragCoord.xy;
  if (uFlipY > 0.5) fc.y = uTargetSize.y - fc.y;
  vec2 opx = uPxOrigin + fc;
  vec2 ouv = opx / uOutSizePx;
  if (ouv.x < 0.0 || ouv.y < 0.0 || ouv.x > 1.0 || ouv.y > 1.0) {
    fragColor = vec4(0.0);
    return;
  }
  vec2 ori;
  vec2 suv;
  // 방향 잡은 그림 1화소 = 그리는 화소 몇 개(가로 · 세로 가장자리 쪽으로)
  vec2 pxPerOri = vec2(uPxPerSrc);
  gLod = uLod;
  if (uPersp > 0.5) {
    // 원근: 사영 행렬 → z 나눗셈. 눈 뒤로 넘어간 곳은 그림 밖
    vec3 ho = uOutToOri * vec3(ouv, 1.0);
    vec3 hs = uOutToSrc * vec3(ouv, 1.0);
    if (ho.z < 1e-4 || hs.z < 1e-4) {
      fragColor = vec4(0.0);
      return;
    }
    ori = ho.xy / ho.z;
    suv = hs.xy / hs.z;
    // 그리는 화소 하나가 그림 화소 몇 개를 덮는가(화소마다 다르다) → 밉 단계 · 가장자리 폭
    vec2 ju = (uOutToOri[0].xy - ori * uOutToOri[0].z) / ho.z * uOriSize / uOutSizePx.x;
    vec2 jv = (uOutToOri[1].xy - ori * uOutToOri[1].z) / ho.z * uOriSize / uOutSizePx.y;
    float tr = dot(ju, ju) + dot(jv, jv);
    float det = ju.x * jv.y - ju.y * jv.x;
    // 더 줄어드는 쪽에 맞춘다(지글거림 없이)
    float smax = sqrt(0.5 * (tr + sqrt(max(tr * tr - 4.0 * det * det, 0.0))));
    gLod = max(0.0, uLodRaw + log2(max(smax * uPxPerSrc, 1e-6)));
    pxPerOri = 1.0 / max(vec2(length(vec2(ju.x, jv.x)), length(vec2(ju.y, jv.y))), vec2(1e-6));
  } else {
    ori = (uOutToOri * vec3(ouv, 1.0)).xy;
    suv = (uOutToSrc * vec3(ouv, 1.0)).xy;
  }
  // 원본 밖(자르기 화면)은 투명. 가장자리는 바깥 한 화소에 걸쳐 부드럽게(안쪽 화소는 늘 불투명)
  vec2 edge = min(ori, 1.0 - ori) * uOriSize * pxPerOri;
  float cover = clamp(min(edge.x, edge.y) + 1.0, 0.0, 1.0);
  if (cover <= 0.0) {
    fragColor = vec4(0.0);
    return;
  }

  // 1. 원본 읽기
  vec3 raw = max(textureLod(uSrc, suv, gLod).rgb, 0.0) * uSrcScale;
  float yRaw = luma(raw);
  vec3 gA = raw;
  if (uUseGuideA > 0.5) gA = max(textureLod(uGuideA, suv, 0.0).rgb, 0.0) * uGuideAScale;
#ifdef DETAIL
  raw = applyDetail(raw, suv, gA);
#endif

  // 전체 보정값 + 부분 보정값
  vec3 gain = uGain;
  float aCon = uContrast;
  float aHl = uHighlights;
  float aSh = uShadows;
  float aCl = uClarity;
  float aSat = uSaturation;
  float overlay = 0.0;
#ifdef LOCAL
  vec3 stops = vec3(0.0);
  for (int i = 0; i < MAX_MASKS; i++) {
    if (i >= uMaskCount) break;
    float w = maskWeight(i, ori);
    if (i == uMaskOverlay) overlay = w;
    aCon += w * uMaskAdjA[i].x;
    aHl += w * uMaskAdjA[i].y;
    aSh += w * uMaskAdjA[i].z;
    aCl += w * uMaskAdjA[i].w;
    stops += w * uMaskAdjB[i].rgb;
    aSat += w * uMaskAdjB[i].a;
  }
  gain *= exp2(stops);
  aCon = clamp(aCon, -1.5, 1.5);
  aHl = clamp(aHl, -1.5, 1.5);
  aSh = clamp(aSh, -1.5, 1.5);
  aCl = clamp(aCl, -1.5, 1.5);
  aSat = clamp(aSat, -1.0, 1.5);
#endif

  // 2. 화이트밸런스 · 노출(선형 곱)
  vec3 c = raw * (uBaseGain * gain);

#ifdef TONE
  // 길잡이: 주변 밝기와의 차이(로그). 선형 곱은 이 차이를 바꾸지 않으니 길잡이를 다시 만들 일이 없다
  float dClar = 0.0;
  float yg = luma(c);
  if (uUseGuideT > 0.5) {
    vec4 g = textureLod(uGuideT, suv, 0.0);
    float lsrc = log2(max(yRaw * uBaseGain, EPS));
    dClar = lsrc - (g.z * lsrc + g.w);
    yg = exp2(log2(max(yg, EPS)) - lsrc + (g.x * lsrc + g.y));
  }

  // 3. 디헤이즈 → 하이라이트 · 섀도 → 4. 기본 톤
  if (uDehaze != 0.0) {
    vec3 air = uAir * gain;
    vec4 g = textureLod(uGuideH, suv, 0.0);
    float m = clamp(min3(raw * uBaseGain / uAir), 0.0, 1.0);
    float dark = clamp(min(g.x * m + g.y, m), 0.0, 1.0);
    c = dehaze(c, yg, uDehaze, dark, air);
  }
  c = toneStage(c, yg, uWhite * max3(gain), aHl, aSh);

  // 5. 명료도 · 잔결 → 화면(감마) 톤
  float dTex = uTexture != 0.0 ? textureDetail(suv, yRaw, gA) : 0.0;
  c = localContrast(c, aCl, dClar, uTexture, dTex);
#else
  // 4. 기본 톤만
  c = toneBase(c, uWhite * max3(gain));
#endif
  vec3 v = srgbEncode(c);
  v = displayStage(v, aCon);

  // 6. 색
#ifdef COLOR
  if (uColorOn > 0.5 || aSat != 0.0) v = colorStage(v, aSat);
#endif
#ifdef LUT3D
  if (uLutStrength > 0.0) v = applyLut(v);
#endif
  if (uFade > 0.0) v = fade(v, uFade);

  if (uOutMode == 1) {
    vec3 lin = srgbDecode(v);
    float mx = max3(lin);
    fragColor = vec4(lin * smoothstep(${f(GLOW_LO)}, ${f(GLOW_HI)}, mx), smoothstep(${f(HALATION_LO)}, ${f(HALATION_HI)}, mx));
    return;
  }

  // 8. 비네팅 → 번짐 → 그레인
#ifdef BLOOM
  {
    vec3 lin = srgbDecode(v);
#ifdef FX
    if (uVignette.x != 0.0) lin = vignette(lin, ouv);
#endif
    lin = addBloom(lin, ouv);
    v = srgbEncode(lin);
  }
#else
#ifdef FX
  if (uVignette.x != 0.0) v = srgbEncode(vignette(srgbDecode(v), ouv));
#endif
#endif
#ifdef FX
  if (uGrain.x > 0.0) v = clamp(grain(v, opx), 0.0, 1.0);
#endif

  if (uClipWarn > 0.5) {
    // 두 채널 이상이 끝에 닿은 곳만(진한 색 하나가 닿은 것은 넘침으로 보지 않는다)
    float mx = max3(v);
    float mn = min3(v);
    float md = v.r + v.g + v.b - mx - mn;
    if (md >= ${f(254.5 / 255)}) v = vec3(1.0, 0.1, 0.1);
    else if (md <= ${f(0.5 / 255)}) v = vec3(0.1, 0.25, 1.0);
  }
#ifdef LOCAL
  if (uMaskOverlay >= 0) v = mix(v, vec3(1.0, 0.18, 0.12), 0.55 * overlay);
#endif

  v = dither(v, ivec2(fc) + uDitherOrigin);
  float a = cover;
  fragColor = vec4(uPremul > 0.5 ? v * a : v, a);
}
`

/** 변형(비트 묶음)에 맞는 조각 셰이더 */
export function fragmentSource(variant: number): string {
  const has = (bit: number): boolean => (variant & bit) !== 0
  const defs =
    (has(V_DETAIL) ? '#define DETAIL\n' : '') +
    (has(V_LOCAL) ? '#define LOCAL\n' : '') +
    (has(V_LUT) ? '#define LUT3D\n' : '') +
    (has(V_BLOOM) ? '#define BLOOM\n' : '') +
    (has(V_TONE) ? '#define TONE\n' : '') +
    (has(V_COLOR) ? '#define COLOR\n' : '') +
    (has(V_FX) ? '#define FX\n' : '')
  return (
    HEADER +
    defs +
    UNIFORMS +
    COMMON +
    TONE_BASE +
    (has(V_TONE) ? TONE : '') +
    DISPLAY +
    (has(V_COLOR) ? OKLAB + COLOR : '') +
    FADE +
    (has(V_LUT) ? LUT3D : '') +
    (has(V_DETAIL) ? DETAIL : '') +
    (has(V_LOCAL) ? MASK : '') +
    (has(V_FX) ? VIGNETTE_GRAIN : '') +
    (has(V_BLOOM) ? BLOOM_ADD : '') +
    DITHER_GLSL +
    MAIN
  )
}
