import { hexToRgb, numParam, strParam } from '@shared/engine/registry'
import type { EffectDef } from './types'

/**
 * Snowflakes on a periodic grid per depth layer: fall + wind drift + per-flake sway.
 * Both axes wrap after TILE cells so looping is exact; near layers are larger and softer (bokeh).
 */
export const snow: EffectDef = {
  uniforms: {
    uAmount: { type: 'f32', value: 0.5 },
    uSize: { type: 'f32', value: 1 },
    uSpeed: { type: 'f32', value: 1 },
    uWind: { type: 'f32', value: 0 },
    uSway: { type: 'f32', value: 0.5 },
    uDepth: { type: 'f32', value: 3 },
    uBlur: { type: 'f32', value: 0.5 },
    uOpacity: { type: 'f32', value: 0.8 },
    uFxColor: { type: 'vec3<f32>', value: [1, 1, 1] },
  },
  fragment: /* glsl */ `
uniform float uAmount, uSize, uSpeed, uWind, uSway, uDepth, uBlur, uOpacity;
uniform vec3 uFxColor;
const float TILE = 24.0;

float snowLayer(vec2 q, float d, int li) {
  float cell = mix(0.035, 0.16, d);
  float fall = mix(0.035, 0.12, d) * uSpeed;           // frame heights per second
  float vy = loopRate(fall / (cell * TILE)) * TILE;     // cells per second, loop-exact
  float vx = loopRate(uWind * fall * 0.9 / (cell * TILE)) * TILE;
  vec2 p = q / cell + vec2(-uTime * vx, -uTime * vy) ;
  vec2 base = floor(p);
  float a = 0.0;
  for (int j = -1; j <= 1; j++)
  for (int i = -1; i <= 1; i++) {
    vec2 c = base + vec2(float(i), float(j));
    vec2 cw = mod(c, TILE);
    vec4 h = hash4(ivec3(int(cw.x), int(cw.y), li + 40));
    if (h.x > uAmount * 0.85) continue;
    float swayAmp = uSway * 0.3;
    float sway = (wave(mix(3.0, 7.0, h.y), h.z) - 0.5) * 2.0 * swayAmp;
    vec2 pos = c + vec2(0.2 + 0.6 * h.z + sway, 0.2 + 0.6 * h.w);
    float r = mix(0.035, 0.075, h.y) * uSize * mix(0.7, 1.25, d);
    float soft = r * (0.35 + uBlur * d * 1.6) + 1.0 / (uFrameSize.y * cell);
    float dist = length(p - pos);
    float f = 1.0 - smoothstep(r - soft * 0.5, r + soft, dist);
    a += f * mix(0.45, 1.0, d) / (1.0 + uBlur * d * 1.2);
  }
  return a;
}

void main() {
  vec2 uv = frameUV();
  vec2 q = vec2(uv.x * aspect(), uv.y);
  int n = int(uDepth + 0.5);
  float a = 0.0;
  for (int i = 0; i < 4; i++) {
    if (i >= n) break;
    float d = n == 1 ? 1.0 : float(i) / float(n - 1);
    a += snowLayer(q + vec2(float(i) * 1.37, float(i) * 0.71), d, i);
  }
  a = clamp(a * uOpacity, 0.0, 1.0);
  finalColor = vec4(uFxColor * a, a);
}
`,
  apply(pass, layer) {
    pass.set('uAmount', numParam(layer, 'amount'))
    pass.set('uSize', numParam(layer, 'size'))
    pass.set('uSpeed', numParam(layer, 'speed'))
    pass.set('uWind', numParam(layer, 'wind'))
    pass.set('uSway', numParam(layer, 'sway'))
    pass.set('uDepth', numParam(layer, 'depth'))
    pass.set('uBlur', numParam(layer, 'blur'))
    pass.set('uOpacity', numParam(layer, 'opacity'))
    pass.set('uFxColor', hexToRgb(strParam(layer, 'color')))
  },
}
