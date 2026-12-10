import { numParam } from '@shared/engine/registry'
import type { EffectDef } from './types'

/** Grading applied to everything below (backdrop effect). Grain is seeded per frame: deterministic. */
export const colorAdjust: EffectDef = {
  backdrop: true,
  uniforms: {
    uExposure: { type: 'f32', value: 0 },
    uContrast: { type: 'f32', value: 0 },
    uSaturation: { type: 'f32', value: 0 },
    uTemperature: { type: 'f32', value: 0 },
    uTint: { type: 'f32', value: 0 },
    uVignette: { type: 'f32', value: 0 },
    uGrain: { type: 'f32', value: 0 },
    uFps: { type: 'f32', value: 30 },
  },
  fragment: /* glsl */ `
uniform float uExposure, uContrast, uSaturation, uTemperature, uTint, uVignette, uGrain, uFps;
void main() {
  vec2 uv = frameUV();
  vec3 c = texture(uBackdrop, uv).rgb;
  c *= exp2(uExposure);
  c *= vec3(1.0 + 0.14 * uTemperature, 1.0 - 0.08 * uTint, 1.0 - 0.14 * uTemperature);
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(luma), c, 1.0 + uSaturation);
  c = (c - 0.5) * (1.0 + uContrast) + 0.5;
  vec2 v = (uv - 0.5) * vec2(aspect(), 1.0);
  float d = length(v) / length(vec2(aspect(), 1.0) * 0.5);
  c *= 1.0 - uVignette * 0.85 * smoothstep(0.35, 1.05, d);
  if (uGrain > 0.0) {
    ivec2 gp = ivec2(uv * vec2(aspect(), 1.0) * 1080.0);
    float frame = floor(uTime * uFps + 0.5);
    float g = hash1(ivec3(gp.x, gp.y, int(frame))) - 0.5;
    c += g * uGrain * 0.09 * (1.0 - 0.5 * luma);
  }
  finalColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`,
  apply(pass, layer, ctx) {
    for (const [u, k] of [
      ['uExposure', 'exposure'],
      ['uContrast', 'contrast'],
      ['uSaturation', 'saturation'],
      ['uTemperature', 'temperature'],
      ['uTint', 'tint'],
      ['uVignette', 'vignette'],
      ['uGrain', 'grain'],
    ] as const)
      pass.set(u, numParam(layer, k))
    pass.set('uFps', ctx.fps)
  },
}
