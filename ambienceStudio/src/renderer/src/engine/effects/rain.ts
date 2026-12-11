import { hexToRgb, numParam, strParam } from '@shared/engine/registry'
import type { EffectDef } from './types'

/**
 * Falling rain in up to 4 depth layers. Each layer is a tape of columns; every column hosts drops in
 * hashed cells. The tape repeats every RAIN_ROWS cells, so with uLoop the motion is exactly periodic.
 */
export const rain: EffectDef = {
  uniforms: {
    uIntensity: { type: 'f32', value: 0.5 },
    uSpeed: { type: 'f32', value: 1 },
    uAngle: { type: 'f32', value: 0 },
    uLength: { type: 'f32', value: 0.5 },
    uSize: { type: 'f32', value: 1 },
    uOpacity: { type: 'f32', value: 0.5 },
    uDepth: { type: 'f32', value: 3 },
    uBlur: { type: 'f32', value: 0.4 },
    uVariation: { type: 'f32', value: 0.3 },
    uFxColor: { type: 'vec3<f32>', value: [1, 1, 1] },
  },
  fragment: /* glsl */ `
uniform float uIntensity, uSpeed, uAngle, uLength, uSize, uOpacity, uDepth, uBlur, uVariation;
uniform vec3 uFxColor;
const float ROWS = 32.0;

float rainLayer(vec2 q, float d, int li) {
  // d: 0 = far, 1 = near
  float cols = mix(150.0, 38.0, d);
  float cellH = mix(0.16, 0.42, d) * mix(0.6, 1.4, uLength);
  float speed = mix(0.9, 2.6, d) * uSpeed;                  // frame heights per second
  float rate = loopRate(speed / (cellH * ROWS));            // tape cycles per second
  float x = q.x * cols;
  float col = floor(x);
  vec2 colH = hash2(ivec3(int(col), li, 11));
  float y = q.y / cellH - uTime * rate * ROWS + colH.x * ROWS;
  float row = mod(floor(y), ROWS);
  vec4 h = hash4(ivec3(int(col), int(row), li));
  // density with slow, loop-safe gusts
  float gust = 1.0 - uVariation * 0.6 * wave(23.0, colH.y * 0.15 + float(li) * 0.21);
  if (h.x > uIntensity * gust) return 0.0;
  float streak = mix(0.35, 0.9, h.y) * mix(0.25, 1.0, uLength);   // fraction of the cell
  float head = mix(streak, 1.0, h.z);
  float fy = fract(y);
  float along = (head - fy) / streak;                        // 0 at head, 1 at tail
  if (along < 0.0 || along > 1.0) return 0.0;
  float widthPx = mix(0.6, 1.9, d) * uSize;                  // stroke width in 1080p pixels
  float w = widthPx / 1080.0 * cols;                         // in column units
  float soft = w * (1.0 + uBlur * d * 3.0) + 1.2 / uFrameSize.y * cols;
  float dx = abs(fract(x) - 0.5 - (h.w - 0.5) * 0.5);
  float a = 1.0 - smoothstep(w * 0.5, w * 0.5 + soft, dx);
  a *= (1.0 - along) * smoothstep(0.0, 0.08, along + 0.02);
  return a * mix(0.35, 1.0, d) / (1.0 + uBlur * d * 1.5);
}

void main() {
  vec2 uv = frameUV();
  vec2 q = vec2((uv.x - 0.5) * aspect(), uv.y - 0.5);
  q = rot2(radians(uAngle)) * q;
  int n = int(uDepth + 0.5);
  float a = 0.0;
  for (int i = 0; i < 4; i++) {
    if (i >= n) break;
    float d = n == 1 ? 1.0 : float(i) / float(n - 1);
    a += rainLayer(q + vec2(float(i) * 0.37, 0.0), d, i);
  }
  a = clamp(a * uOpacity, 0.0, 1.0);
  finalColor = vec4(uFxColor * a, a);
}
`,
  apply(pass, layer) {
    pass.set('uIntensity', numParam(layer, 'intensity'))
    pass.set('uSpeed', numParam(layer, 'speed'))
    pass.set('uAngle', numParam(layer, 'angle'))
    pass.set('uLength', numParam(layer, 'length'))
    pass.set('uSize', numParam(layer, 'dropSize'))
    pass.set('uOpacity', numParam(layer, 'opacity'))
    pass.set('uDepth', numParam(layer, 'depth'))
    pass.set('uBlur', numParam(layer, 'blur'))
    pass.set('uVariation', numParam(layer, 'variation'))
    pass.set('uFxColor', hexToRgb(strParam(layer, 'color')))
  },
}
