import { numParam, strParam } from '@shared/engine/registry'
import type { EffectDef } from './types'

/**
 * Cinemagraph-style animation of the photograph itself (backdrop effect, limited by a mask).
 * Two-phase flow advection moves the real texture along the flow direction without unbounded stretching
 * (two copies offset by half a cycle, cross-faded with triangular weights that always sum to 1), plus
 * a turbulent displacement field that scrolls with the flow, brightness flicker and a warm bloom.
 */
export const animate: EffectDef = {
  backdrop: true,
  uniforms: {
    uDirection: { type: 'f32', value: 0 },
    uSpeed: { type: 'f32', value: 1 },
    uRise: { type: 'f32', value: 0.5 },
    uTurbulence: { type: 'f32', value: 0.5 },
    uScale: { type: 'f32', value: 1 },
    uFlicker: { type: 'f32', value: 0.4 },
    uGlow: { type: 'f32', value: 0.3 },
    uKeyMode: { type: 'f32', value: 1 },
    uKeyThreshold: { type: 'f32', value: 0.35 },
  },
  fragment: /* glsl */ `
uniform float uDirection, uSpeed, uRise, uTurbulence, uScale, uFlicker, uGlow, uKeyMode, uKeyThreshold;

// How much a pixel "is" the animated material: 1 = everything, bright = luminance, white = light and unsaturated.
float keyOf(vec3 c) {
  if (uKeyMode < 0.5) return 1.0;
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float th = uKeyThreshold;
  if (uKeyMode < 1.5) return smoothstep(th, th + 0.25, lum);
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float sat = mx > 0.0 ? (mx - mn) / mx : 0.0;
  return smoothstep(th, th + 0.2, lum) * (1.0 - smoothstep(0.15, 0.45, sat));
}

vec3 sampleAt(vec2 uv, vec2 offsetH) {
  // offsetH is in frame-height units
  return texture(uBackdrop, uv + offsetH / vec2(aspect(), 1.0)).rgb;
}

void main() {
  vec2 uv = frameUV();
  vec2 q = vec2(uv.x * aspect(), uv.y);
  float a = radians(uDirection);
  vec2 dir = vec2(sin(a), -cos(a));            // 0° = up (y points down)
  float t = uTime * uSpeed;

  // Turbulent displacement scrolling along the flow; finer and stronger as turbulence grows.
  vec2 fc = q * 18.0 / uScale - dir * t * 2.2;
  vec2 disp = vec2(fbm(vec3(fc, t * 0.35), 4), fbm(vec3(fc + 17.31, t * 0.35 + 4.1), 4));
  disp *= uTurbulence * 0.0045 * uScale;

  // Two-phase advection: content travels along dir by L per cycle.
  float L = uRise * 0.022;
  float rate = loopRate(0.85 * uSpeed);
  float p0 = fract(uTime * rate);
  float p1 = fract(uTime * rate + 0.5);
  float w0 = 1.0 - abs(2.0 * p0 - 1.0);
  vec3 c0 = sampleAt(uv, -dir * (p0 - 0.5) * L + disp);
  vec3 c1 = sampleAt(uv, -dir * (p1 - 0.5) * L + disp * vec2(-1.0, 1.0));
  vec3 col = c0 * w0 + c1 * (1.0 - w0);

  // Only the material moves: static where neither the original nor the advected pixel matches the key.
  vec3 orig = texture(uBackdrop, uv).rgb;
  float k = max(keyOf(orig), keyOf(col));
  col = mix(orig, col, k);

  // Flicker: brighter parts breathe more than dark ones.
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float f = flicker(uTime, uSpeed);
  col *= 1.0 + uFlicker * (f - 0.5) * 0.55 * smoothstep(0.08, 0.6, lum) * k;
  // Warm bloom on the hottest areas.
  col += uGlow * vec3(1.0, 0.55, 0.2) * smoothstep(0.45, 0.95, lum) * (0.6 + 0.6 * f) * 0.22 * k;
  finalColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`,
  apply(pass, layer) {
    pass.set('uDirection', numParam(layer, 'direction'))
    pass.set('uSpeed', numParam(layer, 'speed'))
    pass.set('uRise', numParam(layer, 'rise'))
    pass.set('uTurbulence', numParam(layer, 'turbulence'))
    pass.set('uScale', numParam(layer, 'scale'))
    pass.set('uFlicker', numParam(layer, 'flicker'))
    pass.set('uGlow', numParam(layer, 'glow'))
    pass.set('uKeyMode', { all: 0, bright: 1, white: 2 }[strParam(layer, 'key')] ?? 1)
    pass.set('uKeyThreshold', numParam(layer, 'keyThreshold'))
  },
}
