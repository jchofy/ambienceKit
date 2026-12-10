/** Integer hash (lowbias32) — identical to `hashU` in the GLSL common chunk. */
export function hashU32(x: number): number {
  x = x >>> 0
  x ^= x >>> 16
  x = Math.imul(x, 0x7feb352d) >>> 0
  x ^= x >>> 15
  x = Math.imul(x, 0x846ca68b) >>> 0
  x ^= x >>> 16
  return x >>> 0
}

/** Deterministic value in [0, 1) from integer inputs. */
export function hash01(...values: number[]): number {
  let h = 0x9e3779b9
  for (const v of values) h = hashU32(h ^ (Math.floor(v) >>> 0))
  return h / 0x100000000
}

/** Seeded PRNG (mulberry32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Combines project and layer seeds into the float seed passed to shaders (kept small for float precision). */
export function layerSeed(projectSeed: number, layerSeedValue: number): number {
  return (hashU32(projectSeed ^ hashU32(layerSeedValue)) % 100_000) / 10
}

/** Snaps a period so that a whole number of them fits in `loop` seconds (no snapping when loop is 0). */
export function snapPeriod(period: number, loop: number): number {
  if (loop <= 0 || period <= 0) return period
  return loop / Math.max(1, Math.round(loop / period))
}
