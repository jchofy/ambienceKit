import type { BlendMode } from '@shared/schemas/layers'
import { QuadPass } from './quad'

export const BLEND_INDEX: Record<BlendMode, number> = {
  normal: 0,
  add: 1,
  screen: 2,
  multiply: 3,
  overlay: 4,
  'soft-light': 5,
  lighten: 6,
  darken: 7,
}

/** Composites a premultiplied layer over an opaque base with opacity, blend mode and optional mask. */
export function createCompositePass(): QuadPass {
  return new QuadPass(
    'composite',
    /* glsl */ `
uniform float uOpacity, uBlend, uHasMask, uMaskInvert;
vec3 blendFn(vec3 b, vec3 s, int m) {
  if (m == 2) return 1.0 - (1.0 - b) * (1.0 - s);
  if (m == 3) return b * s;
  if (m == 4) return mix(2.0 * b * s, 1.0 - 2.0 * (1.0 - b) * (1.0 - s), step(0.5, b));
  if (m == 5) {
    vec3 d = mix(sqrt(b), ((16.0 * b - 12.0) * b + 4.0) * b, step(b, vec3(0.25)));
    return mix(b - (1.0 - 2.0 * s) * b * (1.0 - b), b + (2.0 * s - 1.0) * (d - b), step(0.5, s));
  }
  if (m == 6) return max(b, s);
  if (m == 7) return min(b, s);
  return s;
}
void main() {
  vec3 base = texture(uBase, vUV).rgb;
  vec4 L = texture(uLayer, vUV);
  float m = uHasMask > 0.5 ? texture(uMask, vUV).r : 1.0;
  if (uMaskInvert > 0.5) m = 1.0 - m;
  float k = uOpacity * m;
  int mode = int(uBlend + 0.5);
  vec3 outc;
  if (mode == 1) {
    outc = base + L.rgb * k;
  } else {
    vec3 s = L.a > 0.0001 ? L.rgb / L.a : vec3(0.0);
    outc = mix(base, blendFn(base, s, mode), L.a * k);
  }
  finalColor = vec4(clamp(outc, 0.0, 1.0), 1.0);
}
`,
    {
      uOpacity: { type: 'f32', value: 1 },
      uBlend: { type: 'f32', value: 0 },
      uHasMask: { type: 'f32', value: 0 },
      uMaskInvert: { type: 'f32', value: 0 },
    },
    ['uBase', 'uLayer', 'uMask'],
  )
}

/** Debug view while editing a mask: tints the masked-out area red. */
export function createMaskOverlayPass(): QuadPass {
  return new QuadPass(
    'mask-overlay',
    /* glsl */ `
uniform float uInvert;
void main() {
  vec3 c = texture(uBase, vUV).rgb;
  float m = texture(uMask, vUV).r;
  if (uInvert > 0.5) m = 1.0 - m;
  c = mix(mix(c * 0.45, vec3(0.85, 0.1, 0.2), 0.35), c, m);
  finalColor = vec4(c, 1.0);
}
`,
    { uInvert: { type: 'f32', value: 0 } },
    ['uBase', 'uMask'],
  )
}
