import { layerSeed } from '@shared/engine/random'
import { hexToRgb, numParam, strParam } from '@shared/engine/registry'
import { POSITIONED } from '../glsl'
import type { EffectDef } from './types'

/** Radial (elliptical) light with smooth flicker; can share the flicker of a fire layer. */
export const light: EffectDef = {
  uniforms: {
    uFxColor: { type: 'vec3<f32>', value: [1, 0.7, 0.4] },
    uIntensity: { type: 'f32', value: 0.6 },
    uFalloff: { type: 'f32', value: 1.6 },
    uFlicker: { type: 'f32', value: 0.25 },
    uFlickerSpeed: { type: 'f32', value: 1 },
    uBox: { type: 'vec4<f32>', value: [0.5, 0.5, 0.4, 0.4] },
    uBoxRot: { type: 'f32', value: 0 },
  },
  fragment: /* glsl */ `
${POSITIONED}
uniform vec3 uFxColor;
uniform float uIntensity, uFalloff, uFlicker, uFlickerSpeed;

void main() {
  vec2 b = boxUV();
  float d = length((b - 0.5) * 2.0);
  float g = pow(clamp(1.0 - d, 0.0, 1.0), uFalloff);
  float f = 1.0 - uFlicker * (1.0 - flicker(uTime, uFlickerSpeed));
  float a = g * uIntensity * f;
  finalColor = vec4(uFxColor * min(a, 1.0), clamp(a, 0.0, 1.0));
}
`,
  apply(pass, layer, ctx) {
    pass.set('uFxColor', hexToRgb(strParam(layer, 'color')))
    pass.set('uIntensity', numParam(layer, 'intensity'))
    pass.set('uFalloff', numParam(layer, 'falloff'))
    pass.set('uFlicker', numParam(layer, 'flicker'))
    const syncId = strParam(layer, 'syncWith')
    const fire = syncId ? ctx.layers.find((l) => l.id === syncId && l.type === 'fire') : undefined
    if (fire) {
      // Same seed and speed as the fire → identical flicker curve.
      pass.set('uFlickerSpeed', numParam(fire, 'speed'))
      return { seed: layerSeed(ctx.projectSeed, fire.seed) }
    }
    pass.set('uFlickerSpeed', numParam(layer, 'flickerSpeed'))
  },
}
