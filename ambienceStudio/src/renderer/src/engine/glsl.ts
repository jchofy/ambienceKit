/**
 * Shared GLSL ES 3.0 chunks. PixiJS prepends `#version 300 es` and precision qualifiers.
 * Conventions: `uv` is (0,0) top-left .. (1,1) bottom-right; distances are in frame-height units
 * so effects look identical at any render resolution.
 */

export const QUAD_VERTEX = /* glsl */ `
in vec2 aPosition;
out vec2 vUV;
void main() {
  vUV = aPosition;
  gl_Position = vec4(aPosition * 2.0 - 1.0, 0.0, 1.0);
}
`

export const COMMON = /* glsl */ `
#define PI 3.14159265359
#define TAU 6.28318530718

uniform vec2 uFrameSize;   // render target size in pixels
uniform float uTime;        // seconds (explicit simulation time)
uniform float uLoop;        // loop period in seconds, 0 = no looping
uniform float uSeed;        // layer seed

in vec2 vUV;
out vec4 finalColor;

// uv with y pointing down (verified: Pixi render textures store row 0 at the top).
vec2 frameUV() { return vUV; }
float aspect() { return uFrameSize.x / uFrameSize.y; }

uint hashU(uint x) {
  x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16;
  return x;
}
uint hashI(ivec3 p) {
  return hashU(uint(p.x) ^ hashU(uint(p.y) ^ hashU(uint(p.z) ^ hashU(uint(int(uSeed * 10.0))))));
}
float hash1(ivec3 p) { return float(hashI(p)) / 4294967296.0; }
vec2 hash2(ivec3 p) { uint h = hashI(p); return vec2(float(h & 0xffffu), float(h >> 16)) / 65536.0; }
vec4 hash4(ivec3 p) {
  uint a = hashI(p); uint b = hashU(a ^ 0x9e3779b9U);
  return vec4(float(a & 0xffffu), float(a >> 16), float(b & 0xffffu), float(b >> 16)) / 65536.0;
}

// Rate snapped so that rate * uLoop is an integer: motion repeats exactly every loop.
float loopRate(float rate) {
  if (uLoop <= 0.0) return rate;
  return sign(rate) * max(1.0, floor(abs(rate) * uLoop + 0.5)) / uLoop;
}
// Smooth periodic wave in [0,1] whose period divides the loop.
float wave(float period, float phase) {
  float p = period;
  if (uLoop > 0.0) p = uLoop / max(1.0, floor(uLoop / period + 0.5));
  return 0.5 + 0.5 * sin(TAU * (uTime / p + phase));
}

// Gradient noise (3D), output roughly in [-1, 1].
vec3 grad3(ivec3 p) {
  uint h = hashI(p);
  float u = float(h & 0x3ffu) / 1023.0 * TAU;
  float v = float((h >> 10) & 0x3ffu) / 1023.0 * 2.0 - 1.0;
  float s = sqrt(1.0 - v * v);
  return vec3(s * cos(u), s * sin(u), v);
}
float gnoise(vec3 x) {
  ivec3 i = ivec3(floor(x));
  vec3 f = fract(x);
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n000 = dot(grad3(i + ivec3(0,0,0)), f - vec3(0,0,0));
  float n100 = dot(grad3(i + ivec3(1,0,0)), f - vec3(1,0,0));
  float n010 = dot(grad3(i + ivec3(0,1,0)), f - vec3(0,1,0));
  float n110 = dot(grad3(i + ivec3(1,1,0)), f - vec3(1,1,0));
  float n001 = dot(grad3(i + ivec3(0,0,1)), f - vec3(0,0,1));
  float n101 = dot(grad3(i + ivec3(1,0,1)), f - vec3(1,0,1));
  float n011 = dot(grad3(i + ivec3(0,1,1)), f - vec3(0,1,1));
  float n111 = dot(grad3(i + ivec3(1,1,1)), f - vec3(1,1,1));
  return mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y), mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z) * 1.6;
}
float fbm(vec3 p, int octaves) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 6; i++) {
    if (i >= octaves) break;
    s += a * gnoise(p);
    p = p * 2.03 + vec3(17.1, 3.7, 9.2);
    a *= 0.5;
  }
  return s;
}
// 1D smooth noise in [0,1] used for flicker.
float noise1(float x) {
  float i = floor(x); float f = fract(x);
  float a = hash1(ivec3(int(i), 7, 3)); float b = hash1(ivec3(int(i) + 1, 7, 3));
  return mix(a, b, f * f * (3.0 - 2.0 * f));
}
// Organic flicker in [0,1]; identical for any layer using the same seed and speed.
float flicker(float t, float speed) {
  float x = t * speed;
  return 0.5 * noise1(x * 6.1) + 0.3 * noise1(x * 13.7 + 31.0) + 0.2 * noise1(x * 2.3 + 77.0);
}
mat2 rot2(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
`

/** Extra chunk for layers placed in a box (transform): centre/size in frame fractions, rotation in radians. */
export const POSITIONED = /* glsl */ `
uniform vec4 uBox;
uniform float uBoxRot;
// Local box coordinates: (0,0) top-left .. (1,1) bottom-right of the (rotated) box.
vec2 boxUV() {
  vec2 d = (frameUV() - uBox.xy) * vec2(aspect(), 1.0);
  d = rot2(uBoxRot) * d;
  return d / (uBox.zw * vec2(aspect(), 1.0)) + 0.5;
}
float boxEdgeFade(vec2 b, float m) {
  return smoothstep(0.0, m, b.x) * smoothstep(0.0, m, 1.0 - b.x) * smoothstep(0.0, m, b.y) * smoothstep(0.0, m, 1.0 - b.y);
}
`
