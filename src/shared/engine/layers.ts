import type { Layer, LayerType, Mask } from '../schemas/layers'
import { defaultParams, LAYER_TYPES } from './registry'

function uid(): string {
  return crypto.randomUUID()
}

function randomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0] ?? 1
}

function uniqueName(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base
  for (let i = 2; ; i++) if (!taken.includes(`${base} ${i}`)) return `${base} ${i}`
}

export function createLayer(type: LayerType, existing: Layer[], overrides: Partial<Layer> = {}): Layer {
  const def = LAYER_TYPES[type]
  return {
    id: uid(),
    name: uniqueName(def.label, existing.map((l) => l.name)),
    type,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: def.defaultBlend,
    transform: { ...def.defaultTransform },
    maskInvert: false,
    seed: randomSeed(),
    params: defaultParams(type),
    ...overrides,
  }
}

/** Copy with a new id and seed, so procedural detail differs from the original. */
export function duplicateLayer(layer: Layer, existing: Layer[]): Layer {
  return { ...structuredClone(layer), id: uid(), seed: randomSeed(), name: uniqueName(`${layer.name} copia`, existing.map((l) => l.name)) }
}

export function createMask(existing: Mask[], overrides: Partial<Mask> = {}): Mask {
  return {
    id: uid(),
    name: uniqueName('Máscara', existing.map((m) => m.name)),
    shapes: [],
    feather: 0.004,
    invert: false,
    ...overrides,
  }
}
