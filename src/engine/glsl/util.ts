// 보조 패스 — 원본 줄여 읽기 · 흐림 · 한 점 읽기
import { HEADER } from './common'

/** 원본 → 작은 선형 판. uEncode=1 이면 8비트에 담게 제곱근으로 접는다 */
export const COPY_FS = /* glsl */ `${HEADER}
uniform sampler2D uTex;
uniform vec2 uSize;
uniform float uLod;
uniform float uScale;
uniform float uEncode;
uniform float uEncMax;
out vec4 fragColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec3 c = max(textureLod(uTex, uv, uLod).rgb, 0.0) * uScale;
  if (uEncode > 0.5) c = sqrt(clamp(c / uEncMax, 0.0, 1.0));
  fragColor = vec4(c, 1.0);
}
`

/** 1/4 로 줄이기: 겹선형 4번 = 4×4 상자 평균(밉 없이도 깨끗) */
export const DOWN4_FS = /* glsl */ `${HEADER}
uniform sampler2D uTex;
uniform vec2 uSize;
uniform vec2 uTexel;
uniform float uScale;
out vec4 fragColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec3 c = textureLod(uTex, uv + uTexel * vec2(-1.0, -1.0), 0.0).rgb
    + textureLod(uTex, uv + uTexel * vec2(1.0, -1.0), 0.0).rgb
    + textureLod(uTex, uv + uTexel * vec2(-1.0, 1.0), 0.0).rgb
    + textureLod(uTex, uv + uTexel * vec2(1.0, 1.0), 0.0).rgb;
  fragColor = vec4(max(c, 0.0) * (0.25 * uScale), 1.0);
}
`

/** 한 방향 가우시안. rgb 와 a 의 폭을 따로 준다(글로우 · 할레이션) */
export const BLUR_FS = /* glsl */ `${HEADER}
uniform sampler2D uTex;
uniform vec2 uSize;
uniform vec2 uStep;
uniform vec2 uSigma;
uniform int uRadius;
out vec4 fragColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec2 inv = 0.5 / (uSigma * uSigma);
  vec4 acc = vec4(0.0);
  vec2 sum = vec2(0.0);
  for (int i = -uRadius; i <= uRadius; i++) {
    float x = float(i);
    vec2 w = exp(-x * x * inv);
    vec4 s = texture(uTex, uv + uStep * x);
    acc += vec4(s.rgb * w.x, s.a * w.y);
    sum += w;
  }
  fragColor = vec4(acc.rgb / sum.x, acc.a / sum.y);
}
`

/** 원본 한 점 둘레 5×5 평균(스포이드). uLevel = 읽을 밉 단계 — 큰 그림은 넓게 읽어 노이즈를 고른다 */
export const PICK_FS = /* glsl */ `${HEADER}
uniform sampler2D uTex;
uniform vec2 uUv;
uniform float uScale;
uniform float uEncode;
uniform float uEncMax;
uniform int uLevel;
out vec4 fragColor;
void main() {
  ivec2 size = textureSize(uTex, uLevel);
  ivec2 p = ivec2(uUv * vec2(size));
  vec3 acc = vec3(0.0);
  for (int y = -2; y <= 2; y++)
    for (int x = -2; x <= 2; x++)
      acc += texelFetch(uTex, clamp(p + ivec2(x, y), ivec2(0), size - 1), uLevel).rgb;
  vec3 c = max(acc / 25.0, 0.0) * uScale;
  if (uEncode > 0.5) c = sqrt(clamp(c / uEncMax, 0.0, 1.0));
  fragColor = vec4(c, 1.0);
}
`
