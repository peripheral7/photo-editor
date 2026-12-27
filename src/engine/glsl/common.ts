// 공통 GLSL — 머리말 · 색 변환 · 해시
import { LUMA_B, LUMA_G, LUMA_R } from '../../core/color'
import { LOG_EPS } from '../tuning'

/** GLSL 실수 글자(소수점 보장) */
export const f = (x: number): string => {
  const s = Number(x.toFixed(7)).toString()
  return /[.e]/.test(s) ? s : `${s}.0`
}

export const HEADER = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;
`

/** 화면을 덮는 세모 하나(자료 없이 gl_VertexID 로) */
export const VERTEX = /* glsl */ `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`

export const COMMON = /* glsl */ `
const float EPS = ${f(LOG_EPS)};
const float TAU = 6.28318530718;
const vec3 LUMA = vec3(${f(LUMA_R)}, ${f(LUMA_G)}, ${f(LUMA_B)});

float luma(vec3 c) { return dot(c, LUMA); }
float max3(vec3 c) { return max(c.r, max(c.g, c.b)); }
float min3(vec3 c) { return min(c.r, min(c.g, c.b)); }

vec3 srgbEncode(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
vec3 srgbDecode(vec3 v) {
  v = clamp(v, 0.0, 1.0);
  return mix(v / 12.92, pow((v + 0.055) / 1.055, vec3(2.4)), step(0.04045, v));
}

// 정수 해시(pcg2d) — 기기가 달라도 같은 값
uint hashU(uvec2 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v = v ^ (v >> 16u);
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v = v ^ (v >> 16u);
  return v.x ^ v.y;
}
float hash01(uvec2 p) { return float(hashU(p) >> 8) * (1.0 / 16777216.0); }
`

/** Oklab(선형 sRGB 기준) — 색상 · 채도 · 색 보정을 지각 균등 공간에서 */
export const OKLAB = /* glsl */ `
vec3 rgb2oklab(vec3 c) {
  c = max(c, 0.0);
  vec3 lms = vec3(
    0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b,
    0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b,
    0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b);
  lms = pow(lms, vec3(1.0 / 3.0));
  return vec3(
    0.2104542553 * lms.x + 0.7936177850 * lms.y - 0.0040720468 * lms.z,
    1.9779984951 * lms.x - 2.4285922050 * lms.y + 0.4505937099 * lms.z,
    0.0259040371 * lms.x + 0.7827717662 * lms.y - 0.8086757660 * lms.z);
}
vec3 oklab2rgb(vec3 lab) {
  vec3 lms = vec3(
    lab.x + 0.3963377774 * lab.y + 0.2158037573 * lab.z,
    lab.x - 0.1055613458 * lab.y - 0.0638541728 * lab.z,
    lab.x - 0.0894841775 * lab.y - 1.2914855480 * lab.z);
  lms = lms * lms * lms;
  return vec3(
     4.0767416621 * lms.x - 3.3077115913 * lms.y + 0.2309699292 * lms.z,
    -1.2684380046 * lms.x + 2.6097574011 * lms.y - 0.3413193965 * lms.z,
    -0.0041960863 * lms.x - 0.7034186147 * lms.y + 1.7076147010 * lms.z);
}
// 밝기를 지킨 채 채도를 줄여 0..1 안으로
vec3 intoGamut(vec3 c) {
  float y = clamp(luma(c), 0.0, 1.0);
  float mn = min3(c);
  if (mn < 0.0) c = y + (c - y) * (y / max(y - mn, 1e-6));
  float mx = max3(c);
  if (mx > 1.0) c = y + (c - y) * ((1.0 - y) / max(mx - y, 1e-6));
  return clamp(c, 0.0, 1.0);
}
`
