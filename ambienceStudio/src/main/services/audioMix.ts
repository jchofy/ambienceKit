import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import { audibleTracks, audioAsset, dbToGain, thunderHits, variationExpr } from '@shared/engine/audioPlan'
import type { ClipSound } from '@shared/engine/audioPlan'
import type { AudioTrack, Project } from '@shared/schemas/project'
import { JobCancelledError } from './jobs'
import type { JobContext } from './jobs'
import { runProcess } from './process'

/**
 * Audio of a render, mixed by FFmpeg with the same decisions as the preview (`shared/engine/audioPlan`).
 *
 * - Ambient tracks loop their own baked-loop file for the whole length (so an 8 h video does not repeat
 *   its sound every minute, unlike the picture).
 * - Thunder is rendered once per master loop (the flashes repeat with the loop) and looped the same way.
 * - The master-loop file gets audio that loops without a seam (tail cross-faded into the head); the long
 *   video gets fades in/out instead.
 */

const RATE = 48_000
const n6 = (x: number) => x.toFixed(6)
const LOOP_XFADE_MAX = 2

/** `pan` like Web Audio's StereoPannerNode on a stereo signal (the preview up-mixes mono to stereo first). */
export function panFilter(pan: number): string | null {
  if (Math.abs(pan) < 1e-4) return null
  const x = pan <= 0 ? pan + 1 : pan
  const gl = Math.cos((x * Math.PI) / 2)
  const gr = Math.sin((x * Math.PI) / 2)
  return pan <= 0 ? `pan=stereo|c0=c0+${n6(gl)}*c1|c1=${n6(gr)}*c1` : `pan=stereo|c0=${n6(gl)}*c0|c1=c1+${n6(gr)}*c0`
}

const toStereo = `aresample=${RATE},aformat=sample_fmts=fltp:channel_layouts=stereo`

/** Filters shared by both track types, after the source: EQ, level, pan. */
function trackChain(track: AudioTrack): string[] {
  const out: string[] = []
  if (track.highpassHz > 0) out.push(`highpass=f=${Math.round(track.highpassHz)}`)
  if (track.lowpassHz > 0) out.push(`lowpass=f=${Math.round(track.lowpassHz)}`)
  out.push(`volume=${n6(dbToGain(track.volumeDb))}`)
  const pan = panFilter(track.pan)
  if (pan) out.push(pan)
  return out
}

/**
 * Wraps `[in]` (at least D + F long) into `[out]` of length D that loops seamlessly: its last F seconds
 * continue into the first F seconds, where they fade out over the head fading in.
 */
export function loopWrapFilter(inLabel: string, outLabel: string, D: number, F: number): string {
  return [
    `[${inLabel}]asplit=3[w_a][w_b][w_c]`,
    `[w_a]atrim=0:${n6(F)},asetpts=PTS-STARTPTS,afade=t=in:d=${n6(F)}:curve=qsin[w_head]`,
    `[w_b]atrim=${n6(D)}:${n6(D + F)},asetpts=PTS-STARTPTS,afade=t=out:d=${n6(F)}:curve=qsin[w_tail]`,
    '[w_head][w_tail]amix=inputs=2:normalize=0:duration=first[w_x]',
    `[w_c]atrim=${n6(F)}:${n6(D)},asetpts=PTS-STARTPTS[w_mid]`,
    `[w_x][w_mid]concat=n=2:v=0:a=1[${outLabel}]`,
  ].join(';')
}

/** Biquad low-pass (RBJ cookbook, Q = 1/√2), the same filter Web Audio's BiquadFilterNode uses. */
export function lowpassInPlace(x: Float32Array, channels: number, cutoffHz: number, rate = RATE): void {
  const w0 = (2 * Math.PI * Math.min(cutoffHz, rate * 0.45)) / rate
  const alpha = Math.sin(w0) / (2 * Math.SQRT1_2)
  const cos = Math.cos(w0)
  const a0 = 1 + alpha
  const b0 = (1 - cos) / 2 / a0
  const b1 = (1 - cos) / a0
  const a1 = (-2 * cos) / a0
  const a2 = (1 - alpha) / a0
  for (let c = 0; c < channels; c++) {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0
    for (let i = c; i < x.length; i += channels) {
      const x0 = x[i]!
      const y0 = b0 * x0 + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2
      x2 = x1
      x1 = x0
      y2 = y1
      y1 = y0
      x[i] = y0
    }
  }
}

/** Decodes a file to interleaved stereo float samples at 48 kHz. */
export function decodeStereo(ffmpeg: string, file: string, signal?: AbortSignal): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', file, '-ac', '2', '-ar', String(RATE), '-f', 'f32le', '-'], {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const chunks: Buffer[] = []
    let stderr = ''
    const onAbort = () => child.kill('SIGKILL')
    signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.on('data', (c: Buffer) => chunks.push(c))
    child.stderr.on('data', (c: Buffer) => (stderr = (stderr + c.toString()).slice(-2000)))
    child.once('error', reject)
    child.once('close', (code) => {
      signal?.removeEventListener('abort', onAbort)
      if (code !== 0) return reject(new Error(`No se pudo leer ${file}: ${stderr.trim()}`))
      const buf = Buffer.concat(chunks)
      const out = new Float32Array(Math.floor(buf.length / 4))
      for (let i = 0; i < out.length; i++) out[i] = buf.readFloatLE(i * 4)
      resolve(out)
    })
  })
}

/** 32-bit float stereo WAV. */
export function wavFloat32(samples: Float32Array, rate = RATE): Buffer {
  const data = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)
  const h = Buffer.alloc(44)
  h.write('RIFF', 0)
  h.writeUInt32LE(36 + data.length, 4)
  h.write('WAVE', 8)
  h.write('fmt ', 12)
  h.writeUInt32LE(16, 16)
  h.writeUInt16LE(3, 20) // IEEE float
  h.writeUInt16LE(2, 22)
  h.writeUInt32LE(rate, 24)
  h.writeUInt32LE(rate * 8, 28)
  h.writeUInt16LE(8, 32)
  h.writeUInt16LE(32, 34)
  h.write('data', 36)
  h.writeUInt32LE(data.length, 40)
  return Buffer.concat([h, data])
}

/**
 * One master-loop period of a thunder track. The flashes repeat every loop, so the strikes of one period
 * are summed into a buffer of exactly that length, wrapping around its end: a strike that rolls over the
 * boundary continues at the start, and the file repeats with no seam.
 */
export async function renderThunderLoop(
  ffmpeg: string,
  project: Project,
  track: AudioTrack,
  loopSec: number,
  fileOf: (assetId: string) => string,
  output: string,
  signal?: AbortSignal,
): Promise<number> {
  const frames = Math.round(loopSec * RATE)
  const mix = new Float32Array(frames * 2)
  const hits = thunderHits(project, track, 0, loopSec, loopSec)
  const decoded = new Map<string, Float32Array>()
  for (const h of hits) {
    let src = decoded.get(h.assetId)
    if (!src) {
      src = await decodeStereo(ffmpeg, fileOf(h.assetId), signal)
      decoded.set(h.assetId, src)
    }
    let strike = src
    if (h.lowpassHz > 0) {
      strike = src.slice()
      lowpassInPlace(strike, 2, h.lowpassHz)
    }
    const start = Math.round(h.time * RATE)
    const len = Math.min(strike.length / 2, frames) // a strike never covers itself
    for (let i = 0; i < len; i++) {
      const j = ((start + i) % frames) * 2
      mix[j] = mix[j]! + strike[i * 2]! * h.gain
      mix[j + 1] = mix[j + 1]! + strike[i * 2 + 1]! * h.gain
    }
  }
  await fs.writeFile(output, wavFloat32(mix), { flag: 'wx' })
  return hits.length
}

export interface MixRequest {
  /** Seconds of audio to deliver. */
  lengthSec: number
  /** 'loop' = seamless master-loop audio; 'final' = long video with fades. */
  mode: 'loop' | 'final'
  bitrateKbps: number
  output: string
}

/**
 * Final mix: every audible ambient track (its baked loop repeated from `offset`) and every thunder loop,
 * each with its variation, EQ, level and pan, summed, master level, safety limiter, fades or loop wrap.
 */
export function mixArgs(
  project: Project,
  req: MixRequest,
  fileOf: (assetId: string, loop: boolean) => string,
  thunderFiles: Map<string, string>,
  clips: ClipSound[] = [],
  clipFile: (relativePath: string) => string = (p) => p,
): string[] {
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-n']
  const chains: string[] = []
  let input = 0
  for (const track of audibleTracks(project)) {
    let source: string
    let seek = 0
    if (track.type === 'ambient') {
      const asset = audioAsset(project, track.assetId)!
      const hasLoop = !!asset.loopRelativePath && !!asset.loopDurationSec
      source = fileOf(asset.id, hasLoop)
      const period = hasLoop ? asset.loopDurationSec! : asset.durationSec
      seek = period > 0 ? track.offset % period : 0
    } else {
      const file = thunderFiles.get(track.id)
      if (!file) continue
      source = file
    }
    // The offset is trimmed in the graph: an input `-ss` with `-stream_loop` shifts the output timestamps.
    args.push('-stream_loop', '-1', '-i', source)
    const start = seek > 0 ? [`atrim=start=${n6(seek)}`] : []
    const variation = track.type === 'ambient' ? [`volume='${variationExpr(track)}':eval=frame`] : []
    chains.push(`[${input}:a]${[toStereo, ...start, 'asetpts=PTS-STARTPTS', ...variation, ...trackChain(track)].join(',')}[t${input}]`)
    input++
  }
  // Clip sounds follow their picture: start at its clip time and play at its speed (resampling, like the
  // preview's AudioBufferSourceNode.playbackRate), so they repeat exactly with it in the master loop.
  for (const clip of clips) {
    args.push('-stream_loop', '-1', '-i', clipFile(clip.asset.audioRelativePath))
    const start = clip.startClip > 0 ? [`atrim=start=${n6(clip.startClip)}`] : []
    const speed = Math.abs(clip.rate - 1) > 1e-9 ? [`asetrate=${n6(RATE * clip.rate)}`, `aresample=${RATE}`] : []
    chains.push(`[${input}:a]${[toStereo, ...start, 'asetpts=PTS-STARTPTS', ...speed, `volume=${n6(dbToGain(clip.volumeDb))}`].join(',')}[t${input}]`)
    input++
  }
  const wrapF = Math.min(LOOP_XFADE_MAX, req.lengthSec / 4)
  const mixLength = req.mode === 'loop' ? req.lengthSec + wrapF : req.lengthSec
  if (input === 0) {
    args.push('-f', 'lavfi', '-i', `anullsrc=r=${RATE}:cl=stereo`)
    chains.push(`[0:a]${toStereo}[t0]`)
    input = 1
  }
  const master = [`volume=${n6(dbToGain(project.audioMaster.volumeDb))}`, 'alimiter=limit=0.97:level=false', `atrim=0:${n6(mixLength)}`]
  chains.push(`${Array.from({ length: input }, (_, i) => `[t${i}]`).join('')}amix=inputs=${input}:normalize=0:duration=longest,${master.join(',')}[m]`)
  if (req.mode === 'loop') {
    chains.push(loopWrapFilter('m', 'out', req.lengthSec, wrapF))
  } else {
    const { fadeInSec, fadeOutSec } = project.audioMaster
    const fades = [
      ...(fadeInSec > 0 ? [`afade=t=in:d=${n6(Math.min(fadeInSec, req.lengthSec / 2))}`] : []),
      ...(fadeOutSec > 0 ? [`afade=t=out:st=${n6(Math.max(0, req.lengthSec - fadeOutSec))}:d=${n6(Math.min(fadeOutSec, req.lengthSec / 2))}`] : []),
    ]
    chains.push(`[m]${fades.length ? fades.join(',') : 'anull'}[out]`)
  }
  args.push('-filter_complex', chains.join(';'), '-map', '[out]', '-t', n6(req.lengthSec), '-c:a', 'aac', '-b:a', `${req.bitrateKbps}k`, '-ar', String(RATE), req.output)
  return args
}

/**
 * Length of the master loop's audio: rounded UP to whole AAC frames (1024 samples). AAC pads the last frame
 * with silence that FFmpeg-based players (OBS) do play, so a loop of any other length gets a ~10–20 ms
 * dropout at every repetition. The audio wraps over this exact length instead (≤ 21 ms longer than the
 * picture: the last video frame is held for less than a frame when the file restarts).
 */
export function aacLoopSeconds(sec: number): number {
  return (Math.ceil((sec * RATE) / 1024 - 1e-9) * 1024) / RATE
}

/** Whether the render needs an audio stream at all. */
export function hasAudio(project: Project, clips: ClipSound[] = []): boolean {
  return audibleTracks(project).length > 0 || clips.length > 0
}

/** Renders thunder loops into `workDir`; returns track id → file. Caller removes the files. */
export async function renderThunderLoops(
  ffmpeg: string,
  project: Project,
  loopSec: number,
  fileOf: (assetId: string) => string,
  workFile: (name: string) => Promise<string>,
  ctx: JobContext,
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (const track of audibleTracks(project).filter((t) => t.type === 'thunder')) {
    const file = await workFile(`trueno-${track.id}.wav`)
    out.set(track.id, file)
    const hits = await renderThunderLoop(ffmpeg, project, track, loopSec, fileOf, file, ctx.signal).catch((e: Error) => {
      if (ctx.signal.aborted) throw new JobCancelledError()
      throw new Error(`No se pudieron preparar los truenos de «${track.name}»: ${e.message}`)
    })
    ctx.log(`Truenos «${track.name}»: ${hits} por cada vuelta del bucle`)
  }
  return out
}

export async function runMix(ffmpeg: string, args: string[], output: string, ctx: JobContext): Promise<void> {
  await fs.rm(output, { force: true }) // leftover of our own interrupted render
  const res = await runProcess(ffmpeg, args, { timeoutMs: 6 * 3600_000, signal: ctx.signal })
  if (ctx.signal.aborted) throw new JobCancelledError()
  if (res.code !== 0) throw new Error(`No se pudo mezclar el audio: ${res.stderr.trim()}`)
}
