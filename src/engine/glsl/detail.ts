// 세부 — 노이즈 줄이기(밝기 · 색) · 선명. 원본 이웃 화소를 읽는다(100% 에서 정확, 축소 화면에서는 밉이 평균해 준다)
// 노이즈 줄이기는 두 단계: 가까운 이웃 → 거친 밉의 먼 이웃(한 패스 안에서, 밝기가 비슷한 것만)
// 원본은 부호째 읽는다(RAW 어두운 곳의 음수) — 이웃과 평균한 뒤 맨 끝에서만 0 에서 자른다
import {
  COLOR_BLOTCH_EDGE,
  COLOR_BLOTCH_GROW,
  COLOR_BLOTCH_LUMA,
  COLOR_BLOTCH_MIX,
  COLOR_BLOTCH_REACH,
  COLOR_BLOTCH_SIGMA,
  COLOR_EDGE_SIGMA,
  COLOR_LONE,
  COLOR_NOISE_FAR,
  COLOR_NOISE_SIGMA,
  NOISE_DARK,
  NOISE_DARK_AT,
  NOISE_FLOOR,
  NOISE_FLOOR_MIN,
  NOISE_LOD2,
  NOISE_LONE,
  NOISE_NEAR,
  NOISE_NEG,
  NOISE_NEAR_WEIGHT,
  NOISE_RADIUS2,
  NOISE_SIGMA,
  NOISE_SIGMA2,
  NOISE_SIGMA2_COARSE,
  NOISE_SPREAD,
  SHARPEN_GAIN,
  SHARPEN_MASK,
  SHARPEN_OVER,
  SHARPEN_UNDER_AT,
} from '../tuning'
import { f } from './common'

export const DETAIL = /* glsl */ `
vec3 srcAt(vec2 uv, float lod) { return textureLod(uSrc, uv, lod).rgb * uSrcScale; }
// 같은 원본을 밉 한 단계만 읽는 샘플러로(단계 사이를 섞지 않아 읽는 화소가 절반)
vec3 srcMip(vec2 uv, float lod) { return textureLod(uSrcMip, uv, lod).rgb * uSrcScale; }

// 22.5° 돌린 여덟 방향, 반경은 번갈아 1 · 1.7
const vec2 RING[8] = vec2[8](
  vec2(0.9239, 0.3827), vec2(0.6506, 1.5706), vec2(-0.3827, 0.9239), vec2(-1.5706, 0.6506),
  vec2(-0.9239, -0.3827), vec2(-0.6506, -1.5706), vec2(0.3827, -0.9239), vec2(1.5706, -0.6506));

// 노이즈가 밝기에 덜 매이는 영역(제곱근)에서 본다. 바닥(gFloor) 아래는 선형에 가깝고 부호를 지킨다
float gFloor;
vec3 toRoot(vec3 c) { return sign(c) * (sqrt(abs(c) * uBaseGain + gFloor) - sqrt(gFloor)); }
float fromRoot(float e) { float a = abs(e) + sqrt(gFloor); return sign(e) * (a * a - gFloor) / uBaseGain; }
vec3 fromRoot(vec3 e) { vec3 a = abs(e) + sqrt(gFloor); return sign(e) * (a * a - gFloor) / uBaseGain; }

// raw = 가운데 화소(선형), gA = 잔결 판(넓게 흐린 색)
vec3 applyDetail(vec3 raw, vec2 uv, vec3 gA) {
  float amt = max(uNoise.x, uNoise.y);
  gFloor = ${f(NOISE_FLOOR_MIN)} + ${f(NOISE_FLOOR)} * amt * amt;
  // 가운데가 0 에서 잘려 왔으면 부호 있는 값으로 다시 읽는다
  if (min3(raw) <= 0.0) raw = srcAt(uv, gLod);
  vec3 e0 = toRoot(raw);
  float y0 = luma(e0);
  vec3 e = e0;
  float y = y0;

  if (amt > 0.0) {
    // 어두운 곳은 제곱근 영역에서도 노이즈가 크다(읽기 노이즈) — 문턱을 넓힌다
    float sl = ${f(NOISE_SIGMA)} * uNoise.x * (1.0 + ${f(NOISE_DARK)} * (1.0 - smoothstep(${f(NOISE_DARK_AT[0])}, ${f(NOISE_DARK_AT[1])}, y0 + sqrt(gFloor)))) + 1e-4;
    float sc = ${f(COLOR_NOISE_SIGMA)} * uNoise.y + 1e-4;
    float kl = 0.5 / (sl * sl);
    float kc = 0.5 / (sc * sc);
    // 색 차이가 큰 이웃(색 경계)은 섞지 않는다
    float scc = 0.03 + ${f(COLOR_EDGE_SIGMA)} * uNoise.y;
    float kcc = 0.5 / (scc * scc);
    vec3 c0 = e0 - y0;

    // 1단계: 가까운 네 칸(대각선 이웃) — 밝기가 비슷한 것만 모아 알갱이를 한 번 누른다
    vec2 st = uSrcTexel * (${f(NOISE_NEAR)} + ${f(NOISE_SPREAD)} * amt);
    float wl = 1.0;
    float wc = 1.0;
    float accY = y0;
    vec3 accC = c0;
    vec3 near = vec3(0.0);
    for (int i = 0; i < 4; i++) {
      vec2 o = vec2(i < 2 ? 1.0 : -1.0, (i & 1) == 0 ? 1.0 : -1.0);
      vec3 en = toRoot(srcAt(uv + o * st, gLod));
      float yn = luma(en);
      float dy = yn - y0;
      vec3 dc = (en - yn) - c0;
      float a = exp(-dy * dy * kl);
      float b = exp(-dy * dy * kc - dot(dc, dc) * kcc);
      accY += a * yn;
      wl += a;
      accC += b * (en - yn);
      wc += b;
      near += en;
    }
    near *= 0.25;
    float y1 = accY / wl;

    // 2단계: 거친 밉(4×4 화소를 이미 평균한 값)에서 먼 여덟 칸 — 넓게 뭉친 알갱이(얼룩)까지 걷는다.
    // 두 가지가 다 맞아야 섞는다: 1단계 결과와 밝기가 비슷하고(경계 건너편을 막는다),
    // 가운데의 거친 값과도 비슷할 것(둘 다 노이즈가 적어 문턱을 좁게 잡을 수 있다 — 대비가 낮은 결을 지킨다)
    float lod2 = floor(gLod + 0.5) + ${f(NOISE_LOD2)};
    vec2 st2 = uSrcTexel * ${f(NOISE_RADIUS2)} * (0.6 + 0.4 * amt) * exp2(floor(gLod + 0.5));
    float s2 = sl * ${f(NOISE_SIGMA2)};
    float k2 = 0.5 / (s2 * s2);
    float s3 = sl * ${f(NOISE_SIGMA2_COARSE)};
    float k3 = 0.5 / (s3 * s3);
    vec3 ec0 = toRoot(srcMip(uv, lod2));
    float yc0 = luma(ec0);
    float acc2 = 0.0;
    float w2 = 0.0;
    for (int i = 0; i < 8; i++) {
      vec3 en = toRoot(srcMip(uv + RING[i] * st2, lod2));
      float yn = luma(en);
      float dy = yn - y1;
      float dq = yn - yc0;
      float dy0 = yn - y0;
      vec3 dc = (en - yn) - c0;
      float a = exp(-dy * dy * k2 - dq * dq * k3);
      float b = ${f(COLOR_NOISE_FAR)} * exp(-dy0 * dy0 * kc - dot(dc, dc) * kcc);
      acc2 += a * yn;
      w2 += a;
      accC += b * (en - yn);
      wc += b;
    }
    float yd = (y1 * ${f(NOISE_NEAR_WEIGHT)} + acc2) / (${f(NOISE_NEAR_WEIGHT)} + w2);
    // 외톨이 점(어느 이웃과도 안 닮았다)은 가까운 이웃 평균으로 — 경계를 지키는 평균이 못 지우는 점
    float yNear = luma(near);
    // 밝은 외톨이 점(한 화소짜리 흰 점)도 같이 — 두 화소 넘는 점(눈송이 · 불빛)은 닮은 이웃이 있어 남는다
    float lone = (1.0 - smoothstep(${f(NOISE_LONE[0])}, ${f(NOISE_LONE[1])}, wl - 1.0 + w2)) * min(1.0, uNoise.x * 5.0);
    // 밝기가 음수인 가운데는 있을 수 없는 값 — 밝기 노이즈 줄이기가 꺼져 있어도 이웃 평균으로
    float neg = smoothstep(0.0, ${f(NOISE_NEG)}, -y0);
    lone = max(lone, neg);
    // 음수 가운데는 이웃도 음수일 수 있다 — 거친 값(4×4 평균)보다 어둡게 두지 않는다
    float yFall = mix(yNear, max(yNear, yc0), neg);
    yd = mix(yd, yFall, lone);

    // 색도 마찬가지: 어느 이웃과도 색이 안 닮은 외톨이 점(한 채널만 튄 노이즈)은 거친 값의 색으로
    float loneC = 1.0 - smoothstep(${f(COLOR_LONE[0])} * uNoise.y, ${f(COLOR_LONE[1])} * uNoise.y + 1e-4, wc - 1.0);
    vec3 chroma = mix(accC / wc, ec0 - yc0, loneC);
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
    y = uNoise.x > 0.0 ? yd : mix(y0, yFall, lone);
    // 색 노이즈 줄이기가 꺼져 있으면 외톨이 점만 이웃 색으로
    e = y + (uNoise.y > 0.0 ? chroma : mix(e0 - y0, near - yNear, lone));
  }
  vec3 lin = fromRoot(e);
  // 평균한 뒤에도 음수인 채널: 그 채널만 자르면 진한 색 점이 된다 — 밝기를 지킨 채 무채색 쪽으로 당긴다
  float mn = min3(lin);
  if (mn < 0.0) {
    float yl = luma(lin);
    lin = yl > 0.0 ? yl + (lin - yl) * (yl / (yl - mn)) : vec3(0.0);
  }

  if (uSharpen.x > 0.0) {
    // 흐린 판과의 차이를 더한다(밝기만). 반경이 크면 한 단계 거친 밉에서
    float r = uSharpen.y;
    float lod = gLod + max(0.0, log2(r) - 0.3);
    vec2 st = uSrcTexel * r * 1.4142;
    float sum = 0.0;
    float lo = 1e9;
    float hi = -1e9;
    for (int i = 0; i < 8; i++) {
      vec2 o = i < 4 ? vec2(float(i == 0) - float(i == 1), float(i == 2) - float(i == 3))
        : 0.7071 * vec2(i < 6 ? 1.0 : -1.0, (i & 1) == 0 ? 1.0 : -1.0);
      float yn = luma(toRoot(srcAt(uv + o * st, lod)));
      sum += (i < 4 ? 2.0 : 1.0) * yn;
      lo = min(lo, yn);
      hi = max(hi, yn);
    }
    // 노이즈를 줄인 가운데 값으로 잰다 — 줄인 노이즈를 선명화가 되살리지 않게
    float blur = (4.0 * y + sum) / 16.0;
    float d = y - blur;
    // 가장자리만: 차이가 작은 평평한 곳(노이즈)은 건드리지 않는다
    float th = uSharpen.z * ${f(SHARPEN_MASK)};
    float m = uSharpen.z > 0.0 ? smoothstep(th * 0.4, th * 1.6, abs(d)) : 1.0;
    float ys = y + uSharpen.x * ${f(SHARPEN_GAIN)} * d * m;
    // 지나친 테(링) 막기
    // 이웃 범위 밖의 외톨이 점(노이즈 · 뜨거운 화소)은 더 키우지 않는다
    float span = hi - lo;
    // 어두운 곳은 아래쪽 넘침을 주지 않는다(검은 점)
    float under = ${f(SHARPEN_OVER)} * smoothstep(${f(SHARPEN_UNDER_AT[0])}, ${f(SHARPEN_UNDER_AT[1])}, blur);
    ys = clamp(ys, min(y, lo - span * under), max(y, hi + span * ${f(SHARPEN_OVER)}));
    // 선형 밝기의 비로 곱한다(색은 그대로)
    if (y > 1e-5) lin *= fromRoot(max(ys, 0.0)) / max(fromRoot(y), 1e-9);
  }
  return max(lin, 0.0);
}
`
