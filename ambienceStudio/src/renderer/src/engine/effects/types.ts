import type { Layer } from '@shared/schemas/layers'
import type { UniformSpec } from '../quad'
import type { QuadPass } from '../quad'

export interface EffectContext {
  time: number
  loop: number
  width: number
  height: number
  /** All layers of the scene (for cross-layer links such as light ↔ fire sync). */
  layers: Layer[]
  projectSeed: number
  fps: number
}

export interface EffectDef {
  fragment: string
  uniforms: UniformSpec
  /** Backdrop effects receive the composited image below them as `uBackdrop`. */
  backdrop?: boolean
  /** If set, the engine also provides `uBackdropBlur`: the backdrop blurred by this radius (fraction of height). */
  blurRadius?: (layer: Layer) => number
  /** Writes per-frame uniforms; may override the seed (e.g. to sync flicker). */
  apply(pass: QuadPass, layer: Layer, ctx: EffectContext): { seed?: number } | void
}
