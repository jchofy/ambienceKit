import type { Project, VideoAsset } from '../schemas/project'
import { numParam } from './registry'

/** Shortest master loop we aim for; scenes without clips loop at exactly this length. */
export const MIN_LOOP_SEC = 60
/** Speed changes below this are invisible and reported as "no adjustment". */
export const INVISIBLE_ADJUST = 0.0005
/** Largest speed change accepted for secondary clips before falling back. */
const SECONDARY_ADJUST = 0.005
/** How far past the minimum we search for a common length. */
const MAX_SEARCH_SEC = 300

export interface LoopVideo {
  layerId: string
  assetId: string
  name: string
  /** Seconds of project time per clip repeat at the adjusted speed. */
  periodSec: number
  /** Whole clip repeats inside the master loop. */
  repeats: number
  /** Playback-rate multiplier that makes the clip close exactly on the loop (1 = untouched). */
  rateAdjust: number
}

export interface LoopPlan {
  fps: number
  /** Master loop length in frames: the render covers frames [0, frames). */
  frames: number
  seconds: number
  videos: LoopVideo[]
}

/** Clip seconds that make up one repeat (a baked loop has no extra dissolve). */
export function clipPeriod(asset: VideoAsset, loopFade: number): number {
  const d = asset.durationSec
  const fade = asset.seamlessLoop ? 0 : Math.min(loopFade, d / 3)
  return d - fade
}

interface Candidate {
  layerId: string
  assetId: string
  name: string
  clipPeriod: number
  rate: number
}

function fit(c: Candidate, seconds: number): { repeats: number; adjust: number } {
  const repeats = Math.max(1, Math.round((seconds * c.rate) / c.clipPeriod))
  return { repeats, adjust: (repeats * c.clipPeriod) / (seconds * c.rate) }
}

/**
 * Shortest frame-exact master loop (≥ MIN_LOOP_SEC) in which every visible video clip repeats a whole
 * number of times, so a player repeating the master never shows a cut. The first visible clip (the
 * main one) must fit within an invisible speed change; secondary clips may be nudged by up to 0.5 %.
 * If no length up to MIN_LOOP_SEC + MAX_SEARCH_SEC satisfies both, the main clip still fits exactly and
 * the others take whatever adjustment is needed (reported in `rateAdjust`).
 */
export function computeLoopPlan(project: Pick<Project, 'layers' | 'assets'>, fps: number): LoopPlan {
  const candidates: Candidate[] = []
  for (const layer of project.layers) {
    if (!layer.visible || layer.type !== 'video') continue
    const asset = project.assets.find((a) => a.id === layer.params.assetId)
    const rate = numParam(layer, 'playbackRate')
    if (asset?.kind !== 'video' || rate <= 0) continue
    candidates.push({ layerId: layer.id, assetId: asset.id, name: asset.name, clipPeriod: clipPeriod(asset, numParam(layer, 'loopFade')), rate })
  }
  const first = Math.ceil(MIN_LOOP_SEC * fps)
  const build = (frames: number): LoopPlan => {
    const seconds = frames / fps
    return {
      fps,
      frames,
      seconds,
      videos: candidates.map((c) => {
        const { repeats, adjust } = fit(c, seconds)
        return {
          layerId: c.layerId,
          assetId: c.assetId,
          name: c.name,
          repeats,
          rateAdjust: Math.abs(adjust - 1) < 1e-12 ? 1 : adjust,
          periodSec: seconds / repeats,
        }
      }),
    }
  }
  const [main, ...rest] = candidates
  if (!main) return build(first)
  const last = Math.ceil((MIN_LOOP_SEC + MAX_SEARCH_SEC) * fps)
  let mainOnly: number | null = null
  for (let frames = first; frames <= last; frames++) {
    const seconds = frames / fps
    if (Math.abs(fit(main, seconds).adjust - 1) > INVISIBLE_ADJUST) continue
    mainOnly ??= frames
    if (rest.every((c) => Math.abs(fit(c, seconds).adjust - 1) <= SECONDARY_ADJUST)) return build(frames)
  }
  // Every clip lasts well under a minute, so some length near the minimum always fits the main clip.
  return build(mainOnly ?? first)
}

/** "1:00,8" style label for the loop length. */
export function formatLoopLength(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds - m * 60
  const whole = Math.floor(s)
  const tenth = Math.round((s - whole) * 10)
  const [ws, ts] = tenth === 10 ? [whole + 1, 0] : [whole, tenth]
  return `${m}:${String(ws).padStart(2, '0')}${ts ? `,${ts}` : ''}`
}
