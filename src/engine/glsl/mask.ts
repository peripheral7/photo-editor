// 부분 보정 — 선형 · 원형 범위의 가중치
import { MAX_MASKS } from '../../core/types'

export const MASK = /* glsl */ `
const int MAX_MASKS = ${MAX_MASKS};
uniform int uMaskCount;
uniform int uMaskOverlay;
uniform vec4 uMaskGeo[${MAX_MASKS}];   // x0 y0 x1 y1 (방향 잡은 그림 0..1)
uniform vec4 uMaskShape[${MAX_MASKS}]; // rx ry 기울기(라디안) 부드러움
uniform vec4 uMaskKind[${MAX_MASKS}];  // 원형 여부 · 뒤집기
uniform vec4 uMaskAdjA[${MAX_MASKS}];  // 대비 하이라이트 섀도 명료도
uniform vec4 uMaskAdjB[${MAX_MASKS}];  // 배율(스톱, rgb) 채도

float maskWeight(int i, vec2 ori) {
  vec4 g = uMaskGeo[i];
  vec4 s = uMaskShape[i];
  vec2 p = ori * uOriSize;
  float w;
  if (uMaskKind[i].x < 0.5) {
    vec2 a = g.xy * uOriSize;
    vec2 ab = g.zw * uOriSize - a;
    float t = dot(p - a, ab) / max(dot(ab, ab), 1e-6);
    w = 1.0 - smoothstep(0.0, 1.0, t);
  } else {
    vec2 d = p - g.xy * uOriSize;
    float cs = cos(s.z);
    float sn = sin(s.z);
    d = vec2(cs * d.x + sn * d.y, -sn * d.x + cs * d.y) / max(s.xy * uOriSize, vec2(1e-3));
    w = 1.0 - smoothstep(1.0 - max(s.w, 1e-3), 1.0, length(d));
  }
  return uMaskKind[i].y > 0.5 ? 1.0 - w : w;
}
`
