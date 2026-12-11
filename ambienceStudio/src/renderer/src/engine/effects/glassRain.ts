import { numParam } from '@shared/engine/registry'
import type { EffectDef } from './types'

/**
 * Rain on a window pane (backdrop effect). Static droplets and sliding drops act as small lenses over the
 * scene behind; condensation blurs the view except where drops and their trails have cleared it.
 * Sliding drops use loop-snapped rates and a stick-slip motion so they look natural and loop exactly.
 */
export const glassRain: EffectDef = {
  backdrop: true,
  blurRadius: (layer) => 0.004 + 0.022 * numParam(layer, 'fog'),
  uniforms: {
    uDrops: { type: 'f32', value: 0.5 },
    uSliding: { type: 'f32', value: 0.5 },
    uSpeed: { type: 'f32', value: 1 },
    uSize: { type: 'f32', value: 1 },
    uFog: { type: 'f32', value: 0.3 },
    uRefraction: { type: 'f32', value: 0.6 },
    uTrails: { type: 'f32', value: 0.6 },
  },
  fragment: /* glsl */ `
uniform float uDrops, uSliding, uSpeed, uSize, uFog, uRefraction, uTrails;

// Returns xy = lens normal offset, z = drop coverage, w = cleared (trail) amount.
vec4 staticDrops(vec2 q, float scale, int li) {
  vec2 p = q * scale;
  vec2 c = floor(p);
  vec4 h = hash4(ivec3(int(c.x), int(c.y), 90 + li));
  if (h.x > uDrops * 0.7) return vec4(0.0);
  vec2 center = c + 0.25 + 0.5 * h.yz;
  float r = mix(0.1, 0.3, h.w * h.w * h.w);
  vec2 d = (p - center) / r;
  // slightly flattened bottom-heavy drop
  d.y *= mix(1.0, 0.85, step(0.0, d.y));
  float l = dot(d, d);
  if (l > 1.0) return vec4(0.0);
  float cov = smoothstep(1.0, 0.75, l);
  return vec4(d * sqrt(1.0 - l) * cov, cov, 0.0);
}

vec4 slidingDrops(vec2 q, int li) {
  float colW = 0.07 * uSize;
  vec2 p = vec2(q.x / colW, q.y / colW);
  float col = floor(p.x);
  vec4 h = hash4(ivec3(int(col), li, 140));
  if (h.x > uSliding) return vec4(0.0);
  // Stick-slip descent: pauses then quick slides. Rate is loop-snapped.
  float tapeLen = 14.0;                                   // column cells before the pattern repeats
  float rate = loopRate(mix(0.05, 0.16, h.y) * uSpeed);   // tape cycles per second
  float ph = uTime * rate + h.z;
  float k = floor(ph);
  float f = fract(ph);
  float slip = f + 0.12 * sin(TAU * f * 3.0) * (1.0 - f);  // stays monotonic
  float headY = (k + slip) * tapeLen;
  float y = mod(headY - p.y, tapeLen);
  float sd = y < tapeLen * 0.5 ? y : y - tapeLen;          // > 0 above the head, < 0 below
  float wobble = sin(p.y * 2.3 + h.w * 6.0) * 0.12 + sin(p.y * 5.7) * 0.05;
  float dx = fract(p.x) - 0.5 - wobble * (h.w - 0.3);
  vec2 dd = vec2(dx, -sd) / vec2(0.26, sd < 0.0 ? 0.3 : 0.4);
  float l = dot(dd, dd);
  vec4 res = vec4(0.0);
  if (l < 1.0) {
    float cov = smoothstep(1.0, 0.7, l);
    res = vec4(dd * sqrt(1.0 - l) * cov * 1.4, cov, 1.0);
  }
  // Trail above the drop: cleared fog plus a few tiny droplets left behind.
  float trailLen = mix(2.0, 9.0, uTrails);
  if (sd > 0.2 && sd < trailLen) {
    float fade = 1.0 - sd / trailLen;
    float width = 0.16 * fade + 0.04;
    float clear = (1.0 - smoothstep(width * 0.6, width, abs(dx))) * fade * uTrails;
    res.w = max(res.w, clear);
    // Left-behind droplets are anchored to the glass (absolute y), fading as the trail ages.
    float slot = mod(floor(p.y * 2.5), tapeLen * 2.5);
    vec2 tc = vec2(dx, fract(p.y * 2.5) - 0.5) / vec2(0.06, 0.12);
    float tiny = step(hash1(ivec3(int(col), int(slot), 150 + li)), 0.45) * fade;
    float tl = dot(tc, tc);
    if (tl < 1.0 && tiny > 0.0) {
      float cov = smoothstep(1.0, 0.6, tl) * tiny;
      res.xy += tc * sqrt(1.0 - tl) * cov * 0.6;
      res.z = max(res.z, cov);
    }
  }
  return res;
}

void main() {
  vec2 uv = frameUV();
  vec2 q = vec2(uv.x * aspect(), uv.y);
  vec4 s1 = staticDrops(q, 24.0 / uSize, 0);
  vec4 s2 = staticDrops(q + 0.37, 11.0 / uSize, 1);
  vec4 m1 = slidingDrops(q, 0);
  vec4 m2 = slidingDrops(q + vec2(0.031, 0.5), 1);
  vec2 normal = s1.xy + s2.xy + m1.xy + m2.xy;
  float cover = clamp(s1.z + s2.z + m1.z + m2.z, 0.0, 1.0);
  float cleared = clamp(max(m1.w, m2.w), 0.0, 1.0);

  // Drops behave like tiny lenses: they show a displaced (sharp) view of the scene.
  vec2 offset = normal * 0.012 * uRefraction;
  offset.x /= aspect();
  vec3 sharpView = texture(uBackdrop, uv - offset).rgb * 1.06 + 0.015;
  // uBackdropBlur is a Gaussian-blurred copy of the backdrop (radius driven by fog), made by the engine.
  vec3 fogged = mix(texture(uBackdrop, uv).rgb, texture(uBackdropBlur, uv).rgb, smoothstep(0.0, 0.15, uFog));
  fogged = mix(fogged, fogged * 0.9 + 0.05, uFog * 0.6);   // condensation lifts the blacks slightly
  float clarity = max(cover, cleared * 0.85);
  vec3 col = mix(fogged, sharpView, clarity);
  // Subtle edge shading plus a small specular highlight make drops read as water, not bubbles.
  float rim = cover * (1.0 - cover) * 2.0;
  col *= 1.0 - rim * 0.08;
  float spec = pow(max(0.0, dot(normalize(vec3(normal, 0.6)), normalize(vec3(-0.4, -0.6, 0.7)))), 24.0);
  col += cover * spec * 0.35;
  finalColor = vec4(col, 1.0);
}
`,
  apply(pass, layer) {
    pass.set('uDrops', numParam(layer, 'drops'))
    pass.set('uSliding', numParam(layer, 'sliding'))
    pass.set('uSpeed', numParam(layer, 'speed'))
    pass.set('uSize', numParam(layer, 'size'))
    pass.set('uFog', numParam(layer, 'fog'))
    pass.set('uRefraction', numParam(layer, 'refraction'))
    pass.set('uTrails', numParam(layer, 'trails'))
  },
}
