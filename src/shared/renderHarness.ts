import type { LoopPlan } from './engine/loopPlan'

/** Contract of the engine-only page (`render.html`) used by GPU tests and the offline renderer. */
export interface HarnessRenderOptions {
  loop?: number
  debugMaskId?: string | null
}

export interface RenderHarness {
  init(width: number, height: number): Promise<void>
  load(project: unknown): Promise<void>
  renderAt(t: number, options?: HarnessRenderOptions): Promise<void>
  /** Master loop of the loaded scene (null before `load`). */
  loopPlan(): LoopPlan | null
  /** Renders frame `index` of the master loop and returns its RGBA pixels, top row first. */
  frame(index: number): Promise<Uint8Array>
  /** FNV-1a hash of the last frame's pixels (for determinism checks). */
  hash(): string
  /** PNG data URL of the last frame (for visual inspection). */
  png(): Promise<string>
  videos(): Array<{ path: string; currentTime: number; readyState: number; ready: boolean }>
  /** Average RGB of a normalised rectangle of the last frame. */
  average(x: number, y: number, w: number, h: number): number[]
}
