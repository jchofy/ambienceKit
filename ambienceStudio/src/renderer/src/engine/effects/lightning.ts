import { layerSeed } from '@shared/engine/random'
import { hexToRgb, numParam, strParam } from '@shared/engine/registry'
import { stormBrightness } from '@shared/engine/storm'
import type { EffectDef } from './types'

/** Storm flashes; brightness comes from the deterministic schedule shared with thunder audio. */
export const lightning: EffectDef = {
  uniforms: {
    uFlash: { type: 'f32', value: 0 },
    uFxColor: { type: 'vec3<f32>', value: [0.8, 0.85, 1] },
  },
  fragment: /* glsl */ `
uniform float uFlash;
uniform vec3 uFxColor;
void main() {
  vec2 uv = frameUV();
  float sky = mix(1.0, 0.55, uv.y);
  float a = clamp(uFlash * sky, 0.0, 1.0);
  finalColor = vec4(uFxColor * a, a);
}
`,
  apply(pass, layer, ctx) {
    const flash = stormBrightness(
      ctx.time,
      {
        interval: numParam(layer, 'interval'),
        duration: numParam(layer, 'duration'),
        probability: numParam(layer, 'probability'),
        seed: Math.round(layerSeed(ctx.projectSeed, layer.seed) * 10),
      },
      ctx.loop,
    )
    pass.set('uFlash', flash * numParam(layer, 'intensity'))
    pass.set('uFxColor', hexToRgb(strParam(layer, 'color')))
  },
}
