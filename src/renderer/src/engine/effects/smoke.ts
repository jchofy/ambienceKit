import { hexToRgb, numParam, strParam } from '@shared/engine/registry'
import { POSITIONED } from '../glsl'
import type { EffectDef } from './types'

/** Rising smoke/steam plume from the bottom-centre of the layer box. */
export const smoke: EffectDef = {
  uniforms: {
    uOpacity: { type: 'f32', value: 0.35 },
    uSpeed: { type: 'f32', value: 0.8 },
    uDirection: { type: 'f32', value: 0 },
    uDispersion: { type: 'f32', value: 0.5 },
    uTurbulence: { type: 'f32', value: 0.5 },
    uSize: { type: 'f32', value: 1 },
    uFade: { type: 'f32', value: 0.6 },
    uFxColor: { type: 'vec3<f32>', value: [1, 1, 1] },
    uBox: { type: 'vec4<f32>', value: [0.5, 0.5, 0.2, 0.2] },
    uBoxRot: { type: 'f32', value: 0 },
  },
  fragment: /* glsl */ `
${POSITIONED}
uniform float uOpacity, uSpeed, uDirection, uDispersion, uTurbulence, uSize, uFade;
uniform vec3 uFxColor;

void main() {
  vec2 b = boxUV();
  if (b.x < 0.0 || b.x > 1.0 || b.y < 0.0 || b.y > 1.0) { finalColor = vec4(0.0); return; }
  vec2 p = vec2(b.x - 0.5, 1.0 - b.y);
  float t = uTime * uSpeed;
  float boxAspect = uBox.z * aspect() / uBox.w;
  float center = uDirection * 0.38 * p.y * p.y;
  float spread = mix(0.05, 0.14 + 0.32 * uDispersion, p.y) * uSize;
  vec3 np = vec3(p.x * boxAspect * 2.4 / uSize, p.y * 2.2 / uSize - t * 0.85, t * 0.12);
  float warp = fbm(np * 0.7 + vec3(3.1, 0.0, 0.0), 3) * (0.1 + uTurbulence) * 0.22 * (0.2 + p.y);
  float n = fbm(np + vec3(warp * 4.0, 0.0, 0.0), 5) * 0.5 + 0.5;
  float dx = (p.x - center + warp) / spread;
  float plume = exp(-dx * dx * 2.0);
  float density = plume * smoothstep(0.0, 0.06, p.y) * smoothstep(0.22, 0.75, n);
  density *= 1.0 - smoothstep(1.0 - uFade * 0.85 - 0.08, 1.0, p.y);
  density *= mix(1.0, 1.0 - p.y * 0.8, uFade);
  float a = clamp(density * uOpacity * boxEdgeFade(b, 0.05), 0.0, 1.0);
  finalColor = vec4(uFxColor * a, a);
}
`,
  apply(pass, layer) {
    pass.set('uOpacity', numParam(layer, 'opacity'))
    pass.set('uSpeed', numParam(layer, 'speed'))
    pass.set('uDirection', numParam(layer, 'direction'))
    pass.set('uDispersion', numParam(layer, 'dispersion'))
    pass.set('uTurbulence', numParam(layer, 'turbulence'))
    pass.set('uSize', numParam(layer, 'size'))
    pass.set('uFade', numParam(layer, 'fade'))
    pass.set('uFxColor', hexToRgb(strParam(layer, 'color')))
  },
}
