import { numParam } from '@shared/engine/registry'
import { POSITIONED } from '../glsl'
import type { EffectDef } from './types'

/**
 * Procedural fireplace flames inside the layer box: rising domain-warped fBm shaped into tapering tongues,
 * a glowing ember bed, loop-snapped sparks and a soft glow. The flicker function is shared with light
 * layers synced to this fire.
 */
export const fire: EffectDef = {
  uniforms: {
    uIntensity: { type: 'f32', value: 1 },
    uHeight: { type: 'f32', value: 0.75 },
    uSpeed: { type: 'f32', value: 1 },
    uTemperature: { type: 'f32', value: 0.5 },
    uTurbulence: { type: 'f32', value: 0.5 },
    uWidth: { type: 'f32', value: 0.75 },
    uEmbers: { type: 'f32', value: 0.6 },
    uSparks: { type: 'f32', value: 0.3 },
    uGlow: { type: 'f32', value: 0.45 },
    uBox: { type: 'vec4<f32>', value: [0.5, 0.5, 0.2, 0.2] },
    uBoxRot: { type: 'f32', value: 0 },
  },
  fragment: /* glsl */ `
${POSITIONED}
uniform float uIntensity, uHeight, uSpeed, uTemperature, uTurbulence, uWidth, uEmbers, uSparks, uGlow;

vec3 fireRamp(float x) {
  x = clamp(x * mix(0.8, 1.3, uTemperature), 0.0, 1.3);
  vec3 c = vec3(0.9, 0.12, 0.01) * smoothstep(0.0, 0.3, x);
  c = mix(c, vec3(1.0, 0.42, 0.06), smoothstep(0.25, 0.6, x));
  c = mix(c, vec3(1.0, 0.72, 0.3), smoothstep(0.55, 0.88, x));
  c = mix(c, vec3(1.0, 0.93, 0.78), smoothstep(0.88, 1.2, x) * (0.4 + 0.6 * uTemperature));
  return c;
}

void main() {
  vec2 b = boxUV();
  if (b.x < -0.1 || b.x > 1.1 || b.y < -0.1 || b.y > 1.1) { finalColor = vec4(0.0); return; }
  vec2 p = vec2(b.x - 0.5, 1.0 - b.y);       // p.y: height above the base (0..1)
  float t = uTime * uSpeed;
  float boxAspect = uBox.z * aspect() / uBox.w;
  float h = max(uHeight, 0.05);
  float halfW = max(uWidth * 0.5, 0.05);
  // Flame space: x in [-1, 1] across the base, y in [0, 1] up to the nominal flame height.
  vec2 fp = vec2(p.x / halfW, p.y / h);
  float flick = flicker(uTime, uSpeed);

  // Several independent tongues (hashed position/size, each pulsing on its own), merged with max().
  float heat = 0.0;
  for (int k = 0; k < 5; k++) {
    vec4 hk = hash4(ivec3(k, 3, 200));
    float cx = (hk.x - 0.5) * 1.1;
    float pulse = 0.7 + 0.45 * noise1(uTime * uSpeed * mix(1.2, 2.4, hk.y) + float(k) * 13.7);
    float th = mix(0.45, 1.0, hk.z) * pulse;                      // tongue height (flame units)
    float tw = mix(0.32, 0.6, hk.w);                              // tongue half-width
    vec2 lp = vec2((fp.x - cx) / tw, fp.y / th);
    vec3 q = vec3(lp.x * 0.45 * tw * boxAspect * halfW / h + float(k) * 3.1, lp.y * th * 1.3 - t * 1.4, t * 0.3 + float(k));
    float bend = fbm(q * vec3(1.0, 0.8, 1.0), 4);
    float tear = fbm(q * vec3(3.2, 2.6, 1.7) + vec3(4.3, 0.0, 7.1), 5) * 0.5 + 0.5;
    float x = lp.x + bend * (0.35 + 0.7 * uTurbulence) * lp.y;
    float widthAt = max(mix(1.0, 0.06, pow(clamp(lp.y, 0.0, 1.0), 0.7)), 0.03);
    float body = 1.0 - abs(x) / widthAt;
    float hv = body * 1.2 - lp.y * 0.5 - (1.0 - tear) * (0.3 + 0.8 * lp.y) * (0.55 + uTurbulence);
    hv *= smoothstep(-0.02, 0.06, lp.y) * (1.0 - smoothstep(0.92, 1.25, lp.y));
    // The central tongues run hotter than the outer ones.
    hv *= mix(1.0, 0.75, abs(cx));
    heat = max(heat, hv);
  }
  heat *= uIntensity * (0.88 + 0.24 * flick);
  float flameA = smoothstep(0.0, 0.12, heat);
  vec3 flame = fireRamp(heat * 1.45) * flameA;

  // Ember bed: irregular glowing coals at the base (no hard edges).
  vec2 eb = vec2(p.x / (halfW * 0.85), (p.y - 0.035) / 0.07);
  float bedShape = exp(-dot(eb, eb) * 1.4);
  float en = fbm(vec3(p.x * boxAspect * 26.0, p.y * 26.0, t * 0.22), 3) * 0.5 + 0.5;
  float ember = bedShape * smoothstep(0.42, 0.78, en) * uEmbers * (0.75 + 0.25 * flick);
  vec3 emberCol = mix(vec3(0.5, 0.05, 0.0), vec3(1.0, 0.42, 0.06), smoothstep(0.55, 0.95, en)) * ember;

  // Sparks: rising points on loop-snapped cycles.
  vec3 sparks = vec3(0.0);
  for (int i = 0; i < 14; i++) {
    vec4 hs = hash4(ivec3(i, 0, 300));
    if (hs.x > uSparks) continue;
    float life = loopRate(mix(0.35, 0.8, hs.y) * uSpeed);
    float ph = fract(uTime * life + hs.z);
    vec2 sp = vec2((hs.w - 0.5) * halfW * 0.8 + sin(ph * 9.0 + hs.y * 20.0) * 0.05 * ph, ph * min(h * 1.5, 0.98));
    vec2 d = (p - sp) * vec2(boxAspect, 1.0) * uBox.w;   // in frame-height units
    float r = 1.4 / uFrameSize.y + 0.0012;
    float s = (1.0 - smoothstep(r * 0.3, r, length(d))) * (1.0 - ph) * smoothstep(0.0, 0.1, ph);
    sparks += vec3(1.0, 0.6, 0.2) * s * 1.6;
  }

  // Soft glow around the flames (fades to zero well inside the box).
  vec2 g = vec2(p.x / halfW * 0.7, (p.y - h * 0.3) / h);
  float glow = exp(-dot(g, g) * 2.6) * uGlow * (0.7 + 0.4 * flick) * uIntensity;
  vec3 glowCol = vec3(1.0, 0.42, 0.1) * glow * 0.45;

  float fade = boxEdgeFade(b, 0.04);
  vec3 col = (flame + emberCol + sparks + glowCol) * fade;
  float a = clamp(max(max(flameA, ember), max(glow * 0.45, length(sparks))) * fade, 0.0, 1.0);
  finalColor = vec4(col, a);
}
`,
  apply(pass, layer) {
    pass.set('uIntensity', numParam(layer, 'intensity'))
    pass.set('uHeight', numParam(layer, 'height'))
    pass.set('uSpeed', numParam(layer, 'speed'))
    pass.set('uTemperature', numParam(layer, 'temperature'))
    pass.set('uTurbulence', numParam(layer, 'turbulence'))
    pass.set('uWidth', numParam(layer, 'width'))
    pass.set('uEmbers', numParam(layer, 'embers'))
    pass.set('uSparks', numParam(layer, 'sparks'))
    pass.set('uGlow', numParam(layer, 'glow'))
  },
}
