import { numParam } from '@shared/engine/registry'
import { POSITIONED } from '../glsl'
import type { EffectDef } from './types'

/**
 * Procedural candle flame (flame only, no wick) inside the layer box: a teardrop with a dim blue base, a hot
 * core and an orange rim, plus a soft halo. All motion comes from loop-periodic 1D noise (`pnoise`), so it
 * repeats exactly every loop and never stops: slow sway, faster wobble, height breathing and a ripple that
 * travels up to the tip.
 */
export const candle: EffectDef = {
  uniforms: {
    uIntensity: { type: 'f32', value: 1 },
    uSpeed: { type: 'f32', value: 1 },
    uSway: { type: 'f32', value: 0.45 },
    uFlicker: { type: 'f32', value: 0.4 },
    uWidth: { type: 'f32', value: 1 },
    uBlue: { type: 'f32', value: 0.5 },
    uGlow: { type: 'f32', value: 0.5 },
    uBox: { type: 'vec4<f32>', value: [0.5, 0.5, 0.04, 0.1] },
    uBoxRot: { type: 'f32', value: 0 },
  },
  fragment: /* glsl */ `
${POSITIONED}
uniform float uIntensity, uSpeed, uSway, uFlicker, uWidth, uBlue, uGlow;

// Smooth noise in [0,1] along time whose lattice wraps after a whole number of cells per loop.
float pnoise(float rate, float k) {
  float r = loopRate(rate * uSpeed);
  float x = uTime * r;
  float n = uLoop > 0.0 ? floor(r * uLoop + 0.5) : 1.0e6;
  float i = floor(x); float f = fract(x);
  float a = hash1(ivec3(int(mod(i, n)), int(k), 41));
  float b = hash1(ivec3(int(mod(i + 1.0, n)), int(k), 41));
  return mix(a, b, f * f * (3.0 - 2.0 * f));
}

// Teardrop half-width at height y (flame-length units): round bottom, widest near 0.25, pointed tip.
float halfWidth(float y) {
  float W = 0.16 * uWidth;
  if (y < 0.25) { float u = (0.25 - y) / 0.31; return W * sqrt(max(1.0 - u * u, 0.0)); }
  return W * pow(max(1.0 - (y - 0.25) / 0.75, 0.0), 1.3);
}

void main() {
  vec2 b = boxUV();
  if (b.x < -0.05 || b.x > 1.05 || b.y < -0.05 || b.y > 1.05) { finalColor = vec4(0.0); return; }
  const float BASE = 0.82, LEN = 0.64;          // flame base and nominal length in box fractions
  float flen = LEN * uBox.w;                    // flame length in frame-height units
  float px = (b.x - 0.5) * uBox.z * aspect() / flen;
  float fy = (BASE - b.y) / LEN;

  float sway = uSway * (0.16 * (pnoise(0.35, 1.0) - 0.5) + 0.07 * (pnoise(1.3, 2.0) - 0.5));
  float stretch = 1.0 + uFlicker * (0.22 * (pnoise(0.9, 3.0) - 0.5) + 0.12 * (pnoise(2.7, 4.0) - 0.5));
  float y = fy / stretch;
  float yc = clamp(y, 0.0, 1.0);
  float ripple = uSway * 0.03 * sin(TAU * (y * 1.3 - uTime * loopRate(2.1 * uSpeed))) * yc * yc;
  float x = px - sway * pow(yc, 1.6) - ripple;

  float w = max(halfWidth(y), 1e-4);
  float d = abs(x) / w;
  float tip = 1.0 - smoothstep(0.82, 1.0, y);
  float body = (1.0 - smoothstep(0.55, 1.0, d)) * tip * step(-0.06, y);
  float inner = 1.0 - smoothstep(0.15, 0.95, d);
  float core = (1.0 - smoothstep(0.25, 0.9, abs(x) / (w * 0.55 + 1e-4))) * smoothstep(0.02, 0.14, y) * (1.0 - smoothstep(0.35, 0.72, y));
  float lit = smoothstep(0.0, 0.2, y);          // the bottom of a candle flame burns blue and dim

  float bright = uIntensity * (1.0 + uFlicker * 0.3 * (pnoise(3.3, 5.0) - 0.5));
  vec3 col = mix(vec3(1.0, 0.5, 0.12), vec3(1.0, 0.8, 0.42), inner);
  col = mix(col, vec3(0.95, 0.32, 0.06), smoothstep(0.55, 1.0, y) * (1.0 - core));
  col = mix(col, vec3(1.0, 0.97, 0.88), core);
  vec3 flame = col * body * lit * bright;
  vec3 blue = vec3(0.18, 0.3, 1.0) * body * (1.0 - lit) * uBlue * 0.55 * (0.4 + 0.6 * smoothstep(0.2, 0.9, d));

  // Halo scaled to the box, following the flame and fading to zero at the box edges.
  vec2 g = (b - vec2(0.5 + sway * 0.15 * LEN * uBox.w / (uBox.z * aspect()), BASE - 0.35 * LEN)) * vec2(2.0, 2.2);
  float halo = (exp(-dot(g, g) * 3.0) * 0.7 + exp(-dot(g, g) * 14.0) * 0.5) * uGlow * bright;
  vec3 haloCol = vec3(1.0, 0.58, 0.22) * halo * 0.5;

  float fade = boxEdgeFade(b, 0.05);
  vec3 rgb = (flame + blue + haloCol) * fade;
  float a = clamp(max(body * mix(uBlue * 0.4, 1.0, lit), halo * 0.5) * fade, 0.0, 1.0);
  finalColor = vec4(min(rgb, vec3(a + 1e-4)), a);
}
`,
  apply(pass, layer) {
    pass.set('uIntensity', numParam(layer, 'intensity'))
    pass.set('uSpeed', numParam(layer, 'speed'))
    pass.set('uSway', numParam(layer, 'sway'))
    pass.set('uFlicker', numParam(layer, 'flicker'))
    pass.set('uWidth', numParam(layer, 'width'))
    pass.set('uBlue', numParam(layer, 'blueBase'))
    pass.set('uGlow', numParam(layer, 'glow'))
  },
}
