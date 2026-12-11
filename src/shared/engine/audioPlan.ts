import type { AudioAsset, AudioTrack, Project, VideoAsset } from '../schemas/project'
import type { LoopPlan } from './loopPlan'
import { hash01, layerSeed } from './random'
import { numParam } from './registry'
import { stormEvents } from './storm'
import type { StormParams } from './storm'

/**
 * Audio decisions shared by the preview (Web Audio) and the render (FFmpeg), so both play the same mix.
 * Everything is a pure function of the project and the time: no clock, no Math.random.
 */

export const MIN_DB = -60

export function dbToGain(db: number): number {
  return db <= MIN_DB ? 0 : 10 ** (db / 20)
}

export function audioAsset(project: Project, id: string): AudioAsset | undefined {
  const a = project.assets.find((x) => x.id === id)
  return a?.kind === 'audio' ? a : undefined
}

/** Tracks that make sound: not muted, only the soloed ones if any is soloed, and with something to play. */
export function audibleTracks(project: Project): AudioTrack[] {
  const anySolo = project.audioTracks.some((t) => t.solo)
  return project.audioTracks.filter((t) => {
    if (t.muted || (anySolo && !t.solo)) return false
    if (t.type === 'ambient') return !!audioAsset(project, t.assetId)
    return !!lightningFor(project, t) && t.assetIds.some((id) => audioAsset(project, id))
  })
}

// ── Variation: slow swells of volume ────────────────────────────────────────────────────────────

/** Three slow sines (periods 20–90 s) with seeded phases; amplitudes sum to 1. */
export function variationTerms(track: Pick<AudioTrack, 'seed'>): Array<{ amp: number; period: number; phase: number }> {
  const amps = [0.5, 0.3, 0.2]
  const base = [23, 41, 79]
  return amps.map((amp, i) => ({
    amp,
    period: base[i]! * (0.85 + 0.3 * hash01(track.seed, i, 1)),
    phase: Math.PI * 2 * hash01(track.seed, i, 2),
  }))
}

/** Linear gain factor in [1 − 0.6·variation, 1]. */
export function variationGain(track: Pick<AudioTrack, 'seed' | 'variation'>, t: number): number {
  if (track.variation <= 0) return 1
  const s = variationTerms(track).reduce((acc, v) => acc + v.amp * Math.sin((2 * Math.PI * t) / v.period + v.phase), 0)
  return 1 - track.variation * 0.6 * (0.5 + 0.5 * s)
}

/** The same curve as an FFmpeg `volume` expression of `t` (seconds of the output). */
export function variationExpr(track: Pick<AudioTrack, 'seed' | 'variation'>): string {
  if (track.variation <= 0) return '1'
  const s = variationTerms(track)
    .map((v) => `${v.amp}*sin(2*PI*t/${v.period}+${v.phase})`)
    .join('+')
  return `1-${track.variation * 0.6}*(0.5+0.5*(${s}))`
}

// ── Thunder ─────────────────────────────────────────────────────────────────────────────────────

export function lightningFor(project: Project, track: AudioTrack) {
  return project.layers.find((l) => l.id === track.syncWith && l.type === 'lightning' && l.visible)
}

/** Exactly the schedule the lightning layer draws (same params, seed and loop as effects/lightning.ts). */
export function stormParamsFor(project: Project, layer: Project['layers'][number]): StormParams {
  return {
    interval: numParam(layer, 'interval'),
    duration: numParam(layer, 'duration'),
    probability: numParam(layer, 'probability'),
    seed: Math.round(layerSeed(project.seed, layer.seed) * 10),
  }
}

export interface ThunderHit {
  /** When the thunder starts (flash time + travel delay). */
  time: number
  flashTime: number
  assetId: string
  gain: number
  /** Distant thunder loses its highs; 0 = no filter. */
  lowpassHz: number
}

/** Longest delay between a flash and its thunder. */
export const MAX_THUNDER_DELAY = 5

function hitFor(track: AudioTrack, flash: { time: number; strength: number }, loop: number, pool: string[]): ThunderHit {
  // Hash the time inside the loop so every repetition of the loop sounds the same (render repeats it).
  const key = Math.round((loop > 0 ? ((flash.time % loop) + loop) % loop : flash.time) * 1000)
  const delay = 0.15 + track.distance * (1.5 + 3 * hash01(track.seed, key, 7))
  return {
    time: flash.time + delay,
    flashTime: flash.time,
    assetId: pool[Math.floor(hash01(track.seed, key, 8) * pool.length)] ?? pool[0]!,
    gain: flash.strength * (1 - 0.45 * track.distance),
    lowpassHz: track.distance > 0.05 ? Math.round(600 + 17_400 * (1 - track.distance) ** 2) : 0,
  }
}

/** Thunder that starts in [from, to), following the flashes of the linked lightning layer. */
export function thunderHits(project: Project, track: AudioTrack, from: number, to: number, loop: number): ThunderHit[] {
  const layer = lightningFor(project, track)
  const pool = track.assetIds.filter((id) => audioAsset(project, id))
  if (!layer || track.type !== 'thunder' || !pool.length) return []
  return stormEvents(from - MAX_THUNDER_DELAY, to, stormParamsFor(project, layer), loop)
    .map((ev) => hitFor(track, ev, loop, pool))
    .filter((h) => h.time >= from && h.time < to)
}

// ── Sound of video clips ────────────────────────────────────────────────────────────────────────

export interface ClipSound {
  layerId: string
  name: string
  asset: VideoAsset & { audioRelativePath: string }
  /** Playback speed of the picture (layer speed × the loop plan's invisible adjustment). */
  rate: number
  /** Second of the clip's sound heard at scene time 0. */
  startClip: number
  volumeDb: number
  muted: boolean
}

/**
 * Every visible video layer whose clip has sound plays it by default, locked to its picture: clip time =
 * (t + offset) × rate, wrapping at the clip length (its sound was baked into the same loop). The layer's
 * «Silenciar sonido» removes it; a soloed audio track silences clips too.
 */
export function clipSounds(project: Project, plan: Pick<LoopPlan, 'videos'> | null, includeSilent = false): ClipSound[] {
  const anySolo = project.audioTracks.some((t) => t.solo)
  const out: ClipSound[] = []
  for (const layer of project.layers) {
    if (layer.type !== 'video' || !layer.visible) continue
    const asset = project.assets.find((a) => a.id === layer.params.assetId)
    if (asset?.kind !== 'video' || !asset.audioRelativePath || !asset.seamlessLoop) continue
    const muted = layer.params.soundMuted === true || anySolo
    if (muted && !includeSilent) continue
    const rate = numParam(layer, 'playbackRate') * (plan?.videos.find((v) => v.layerId === layer.id)?.rateAdjust ?? 1)
    const period = asset.durationSec
    out.push({
      layerId: layer.id,
      name: layer.name,
      asset: asset as ClipSound['asset'],
      rate,
      startClip: (((numParam(layer, 'offset') * rate) % period) + period) % period,
      volumeDb: numParam(layer, 'soundVolume'),
      muted,
    })
  }
  return out
}
