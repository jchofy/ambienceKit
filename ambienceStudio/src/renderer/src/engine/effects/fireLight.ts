/**
 * Relighting from two plates: the project background (fire off) and an AI-edited copy with the fire lit.
 * gain = blur(lit) / blur(unlit) is a low-frequency light map (robust to small misalignment between plates);
 * the backdrop is multiplied by mix(1, gain, k(t)) where k follows the fire clip's brightness.
 */
export const FIRE_LIGHT_FRAGMENT = /* glsl */ `
uniform float uK;
void main() {
  vec2 uv = frameUV();
  vec3 base = texture(uBackdrop, uv).rgb;
  vec3 lit = texture(uLitBlur, uv).rgb;
  vec3 unlit = texture(uUnlitBlur, uv).rgb;
  vec3 gain = clamp((lit + 0.02) / (unlit + 0.02), vec3(0.6), vec3(6.0));
  vec3 col = base * mix(vec3(1.0), gain, uK);
  finalColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`

/** Brightness of a clip at time `time` (seconds), smoothed over a window, normalised to roughly −1..1. */
export function clipLumaSignal(curve: number[], fps: number, time: number, smoothing: number): number {
  if (curve.length === 0) return 0
  let min = Infinity
  let max = -Infinity
  let sum = 0
  for (const v of curve) {
    if (v < min) min = v
    if (v > max) max = v
    sum += v
  }
  const mean = sum / curve.length
  const range = Math.max(1e-3, max - min)
  const half = Math.round(smoothing * fps * 0.25) // up to ±0.25 s
  const centre = Math.floor(time * fps)
  let acc = 0
  let n = 0
  for (let i = centre - half; i <= centre + half; i++) {
    const idx = ((i % curve.length) + curve.length) % curve.length
    acc += curve[idx]!
    n++
  }
  return ((acc / n - mean) / range) * 2
}
