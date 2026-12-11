import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { formatLoopLength, INVISIBLE_ADJUST } from '@shared/engine/loopPlan'
import type { LoopPlan } from '@shared/engine/loopPlan'
import type { Project } from '@shared/schemas/project'
import type { EncoderInfo } from '@shared/schemas/settings'
import { uniquePath } from './fsUtils'
import { JobCancelledError } from './jobs'
import type { JobContext } from './jobs'
import { logger } from './logger'
import { probeMedia } from './media'
import { runProcess } from './process'

/** Draws master-loop frames; in the app it is a hidden window running `render.html`. */
export interface FrameSource {
  open(project: Project, width: number, height: number): Promise<LoopPlan>
  /** RGBA, top row first, exactly width × height × 4 bytes. */
  frame(index: number): Promise<Uint8Array>
  close(): Promise<void>
}

export interface RenderRequest {
  /** Final length to deliver; ≤ the master loop means "only the loop". */
  targetSec: number
}

export interface RenderResult {
  loopFile: string
  finalFile?: string
  plan: LoopPlan
  seam: SeamCheck
}

export interface SeamCheck {
  /** Mean grey difference between the last and the first frame (what a player shows when it wraps). */
  seam: number
  /** Mean difference between consecutive frames inside the loop. */
  typical: number
}

export interface RenderDeps {
  ffmpegPath: () => Promise<string>
  ffprobePath: () => Promise<string>
  /** Encoders that passed a real encode test (cached by the caller). */
  workingEncoders: () => Promise<EncoderInfo[]>
  frameSource: () => FrameSource
  outputDir: (project: Project) => string
}

/**
 * Software first: on mostly static ambience scenes hardware encoders (measured: VideoToolbox) undershoot the
 * bitrate and every keyframe makes still areas "breathe" (3× the jump of libx265 at the same bitrate). The
 * engine, not the encoder, limits render speed (4K: ~11 fps engine vs ~20 fps libx265 fast), so it costs nothing.
 */
const PREFERRED: Record<'h264' | 'hevc', string[]> = {
  hevc: ['libx265', 'hevc_videotoolbox', 'hevc_nvenc', 'hevc_qsv', 'hevc_amf'],
  h264: ['libx264', 'h264_videotoolbox', 'h264_nvenc', 'h264_qsv', 'h264_amf'],
}

export function pickEncoder(codec: 'h264' | 'hevc', requested: string, working: EncoderInfo[]): string {
  const names = new Set(working.map((e) => e.name))
  if (requested !== 'auto') {
    if (!names.has(requested)) throw new Error(`El codificador ${requested} no está disponible o no pasó la prueba`)
    return requested
  }
  const found = PREFERRED[codec].find((n) => names.has(n))
  if (!found) throw new Error(`No hay ningún codificador ${codec.toUpperCase()} que funcione en este equipo`)
  return found
}

/** FFmpeg arguments for raw RGBA frames on stdin → constant-bitrate MP4 with fixed GOP. */
export function encodeArgs(o: {
  width: number
  height: number
  fps: number
  frames: number
  encoder: string
  codec: 'h264' | 'hevc'
  bitrateKbps: number
  gop: number
  output: string
}): string[] {
  const rate = `${o.bitrateKbps}k`
  const args = [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-n',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${o.width}x${o.height}`, '-framerate', String(o.fps), '-i', 'pipe:0',
    '-frames:v', String(o.frames),
    '-c:v', o.encoder, '-b:v', rate, '-maxrate', rate, '-bufsize', `${o.bitrateKbps * 2}k`,
    // RGB → YUV with the BT.709 matrix the file is tagged with (swscale defaults to BT.601).
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
    // Keyframes exactly every `gop` frames and closed GOPs: the file can be cut at any keyframe and repeated
    // by stream copy without broken references.
    '-g', String(o.gop), '-keyint_min', String(o.gop), '-force_key_frames', `expr:eq(mod(n,${o.gop}),0)`,
    '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
  ]
  if (o.encoder === 'libx264') args.push('-preset', 'fast', '-sc_threshold', '0', '-flags', '+cgop')
  if (o.encoder === 'libx265') {
    args.push('-preset', 'fast', '-x265-params', `keyint=${o.gop}:min-keyint=${o.gop}:scenecut=0:open-gop=0:log-level=error`)
  }
  if (o.codec === 'hevc') args.push('-tag:v', 'hvc1')
  args.push('-movflags', '+faststart', '-an', o.output)
  return args
}

/** Base for output names; `uniquePath` sanitises the final file name. */
function safeName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, 120) || 'ambience'
}

function hoursLabel(sec: number): string {
  const h = sec / 3600
  if (Number.isInteger(h)) return `${h}h`
  const m = Math.round(sec / 60)
  return m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` : `${m}min`
}

/** Grey thumbnails of every frame: compares the wrap (last → first) with ordinary consecutive frames. */
export async function measureSeam(ffmpegPath: string, file: string): Promise<SeamCheck> {
  const W = 192
  const H = 108
  const frames = await new Promise<Buffer>((resolve, reject) => {
    const child = spawn(ffmpegPath, ['-v', 'error', '-nostdin', '-i', file, '-an', '-vf', `scale=${W}:${H},format=gray`, '-f', 'rawvideo', '-'], {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const chunks: Buffer[] = []
    let err = ''
    child.stdout.on('data', (c: Buffer) => chunks.push(c))
    child.stderr.on('data', (c: Buffer) => (err += c.toString()))
    child.once('error', reject)
    child.once('close', (code) => (code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`No se pudo comprobar el empalme: ${err.trim()}`))))
  })
  const n = W * H
  const count = Math.floor(frames.length / n)
  if (count < 2) throw new Error('El vídeo tiene menos de 2 fotogramas')
  const diff = (a: number, b: number) => {
    let s = 0
    for (let i = 0; i < n; i++) s += Math.abs(frames[a * n + i]! - frames[b * n + i]!)
    return s / n
  }
  let total = 0
  for (let i = 0; i + 1 < count; i++) total += diff(i, i + 1)
  return { seam: diff(count - 1, 0), typical: total / (count - 1) }
}

async function countFrames(ffprobe: string, file: string): Promise<number> {
  const res = await runProcess(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file], {
    timeoutMs: 600_000,
  })
  return Number.parseInt(res.stdout.trim(), 10)
}

/**
 * Renders the scene's master loop frame by frame into an MP4 (validated with FFprobe and a seam check),
 * then — if a longer video was requested — repeats it to that length by stream copy (no re-encode).
 */
export async function renderProject(project: Project, req: RenderRequest, deps: RenderDeps, ctx: JobContext): Promise<RenderResult> {
  const ex = project.exportSettings
  const { width, height } = ex.resolution
  const ffmpeg = await deps.ffmpegPath()
  const ffprobe = await deps.ffprobePath()
  const encoder = pickEncoder(ex.codec, ex.encoder, await deps.workingEncoders())
  const dir = deps.outputDir(project)
  await fs.mkdir(dir, { recursive: true })

  ctx.stage('Preparando la escena', null)
  const source = deps.frameSource()
  let partial: string | null = null
  let encoded: string | null = null
  try {
    const plan = await source.open(project, width, height)
    if (plan.fps !== ex.fps) throw new Error('El motor calculó el bucle con otros fps')
    const secs = Math.round(plan.seconds)
    const label = `${Math.floor(secs / 60)}m${String(secs % 60).padStart(2, '0')}s`
    const base = safeName(ex.fileName || project.name)
    const loopFile = await uniquePath(dir, `${base}-bucle-${label}.mp4`)
    partial = `${loopFile}.part.mp4`
    await fs.rm(partial, { force: true }) // leftover of our own interrupted render
    const adjusted = plan.videos.filter((v) => Math.abs(v.rateAdjust - 1) > INVISIBLE_ADJUST)
    ctx.log(
      `Bucle maestro: ${formatLoopLength(plan.seconds)} (${plan.frames} fotogramas a ${plan.fps} fps), ${width}×${height}, ${encoder} ${ex.bitrateKbps} kbps` +
        (plan.videos.length ? ` · ${plan.videos.map((v) => `${v.name} ×${v.repeats}`).join(', ')}` : '') +
        (adjusted.length ? ` · ajustes: ${adjusted.map((v) => `${v.name} ${((v.rateAdjust - 1) * 100).toFixed(2)} %`).join(', ')}` : ''),
    )

    // Warm-up: the loop's own tail (one GOP) is encoded first, so the loop's first frame is an ordinary
    // mid-stream keyframe (the encoder starts "cold" otherwise and the seam pulses); it is cut off afterwards.
    const gop = Math.max(1, Math.min(ex.gopFrames, plan.frames))
    const warmup = plan.frames >= 2 * gop ? gop : 0
    const total = warmup + plan.frames
    const sourceIndex = (j: number) => (j - warmup + plan.frames) % plan.frames
    encoded = `${loopFile}.enc.mp4`
    await fs.rm(encoded, { force: true })
    const child = spawn(
      ffmpeg,
      encodeArgs({ width, height, fps: plan.fps, frames: total, encoder, codec: ex.codec, bitrateKbps: ex.bitrateKbps, gop, output: encoded }),
      { shell: false, stdio: ['pipe', 'ignore', 'pipe'] },
    )
    let stderr = ''
    child.stderr.on('data', (c: Buffer) => (stderr = (stderr + c.toString()).slice(-8000)))
    const exited = new Promise<number | null>((resolve) => child.once('close', resolve))
    child.stdin.on('error', () => undefined) // reported through the exit code
    const kill = () => child.kill('SIGKILL')
    ctx.signal.addEventListener('abort', kill, { once: true })

    const started = Date.now()
    let lastReport = 0
    let engineMs = 0
    let encoderMs = 0
    const expected = width * height * 4
    // Pipeline: the engine draws frame i + 1 while FFmpeg consumes frame i (at most 2 frames in flight).
    let next: Promise<Uint8Array> | null = source.frame(sourceIndex(0))
    for (let i = 0; i < total; i++) {
      if (ctx.signal.aborted) {
        next?.catch(() => undefined)
        throw new JobCancelledError()
      }
      const t0 = Date.now()
      const px = await next!
      engineMs += Date.now() - t0
      next = i + 1 < total ? source.frame(sourceIndex(i + 1)) : null
      if (px.byteLength !== expected) {
        next?.catch(() => undefined)
        throw new Error(`Fotograma ${i}: ${px.byteLength} bytes, se esperaban ${expected}`)
      }
      const t1 = Date.now()
      // Backpressure: never queue more than one frame in FFmpeg's pipe.
      if (!child.stdin.write(px)) {
        await new Promise<void>((resolve, reject) => {
          const onDrain = () => {
            child.off('close', onClose)
            resolve()
          }
          const onClose = () => reject(new Error(`FFmpeg terminó antes de tiempo: ${stderr.trim()}`))
          child.stdin.once('drain', onDrain)
          child.once('close', onClose)
        }).catch((e: unknown) => {
          next?.catch(() => undefined)
          throw e
        })
      }
      encoderMs += Date.now() - t1
      const now = Date.now()
      if (now - lastReport > 500 || i === total - 1) {
        lastReport = now
        const done = i + 1
        const fps = done / Math.max(0.001, (now - started) / 1000)
        const eta = (total - done) / fps
        ctx.stage(`Fotograma ${done}/${total} · ${fps.toFixed(1)} fps · quedan ${formatLoopLength(eta).replace(/,\d$/, '')}`, (done / total) * 0.9)
      }
    }
    child.stdin.end()
    const code = await exited
    ctx.signal.removeEventListener('abort', kill)
    if (ctx.signal.aborted) throw new JobCancelledError()
    if (code !== 0) throw new Error(`FFmpeg falló (${code}): ${stderr.trim()}`)
    ctx.log(
      `Render del bucle: ${((Date.now() - started) / 1000).toFixed(1)} s (${(total / ((Date.now() - started) / 1000)).toFixed(1)} fps, ${warmup} de calentamiento) · ` +
        `esperando al motor ${(engineMs / 1000).toFixed(1)} s, esperando a FFmpeg ${(encoderMs / 1000).toFixed(1)} s`,
    )

    ctx.stage('Recortando el calentamiento', 0.91)
    const cut = await runProcess(
      ffmpeg,
      ['-hide_banner', '-nostdin', '-loglevel', 'error', '-n', '-ss', String(warmup / plan.fps), '-i', encoded, '-c', 'copy', '-frames:v', String(plan.frames), '-movflags', '+faststart', partial],
      { timeoutMs: 600_000, signal: ctx.signal },
    )
    if (ctx.signal.aborted) throw new JobCancelledError()
    if (cut.code !== 0) throw new Error(`No se pudo recortar el calentamiento: ${cut.stderr.trim()}`)
    await fs.rm(encoded, { force: true })
    encoded = null

    ctx.stage('Validando con FFprobe', 0.92)
    const info = await probeMedia(ffprobe, partial)
    const frames = await countFrames(ffprobe, partial)
    if (info.kind !== 'video' || info.width !== width || info.height !== height) {
      throw new Error(`Salida inválida: ${info.width}×${info.height}, se esperaba ${width}×${height}`)
    }
    if (frames !== plan.frames) throw new Error(`Salida con ${frames} fotogramas, se esperaban ${plan.frames}`)
    if (info.codec !== ex.codec) throw new Error(`Códec de salida ${info.codec}, se esperaba ${ex.codec}`)
    await fs.rename(partial, loopFile)
    partial = null

    ctx.stage('Comprobando el empalme del bucle', 0.95)
    const seam = await measureSeam(ffmpeg, loopFile)
    ctx.log(`Empalme del bucle: ${seam.seam.toFixed(2)} (movimiento normal entre fotogramas: ${seam.typical.toFixed(2)})`)
    const files = [loopFile]
    ctx.setFiles(files)

    let finalFile: string | undefined
    if (req.targetSec > plan.seconds + 0.5) {
      ctx.stage(`Alargando a ${hoursLabel(req.targetSec)} sin recodificar`, 0.97)
      finalFile = await uniquePath(dir, `${base}-${hoursLabel(req.targetSec)}.mp4`)
      partial = `${finalFile}.part.mp4`
      await fs.rm(partial, { force: true })
      const res = await runProcess(
        ffmpeg,
        ['-hide_banner', '-nostdin', '-loglevel', 'error', '-n', '-stream_loop', '-1', '-i', loopFile, '-t', String(req.targetSec), '-c', 'copy', '-movflags', '+faststart', partial],
        { timeoutMs: 6 * 3600_000, signal: ctx.signal },
      )
      if (ctx.signal.aborted) throw new JobCancelledError()
      if (res.code !== 0) throw new Error(`No se pudo alargar el vídeo: ${res.stderr.trim()}`)
      const long = await probeMedia(ffprobe, partial)
      if (!long.durationSec || Math.abs(long.durationSec - req.targetSec) > 1) {
        throw new Error(`El vídeo alargado dura ${long.durationSec?.toFixed(1)} s, se esperaban ${req.targetSec} s`)
      }
      await fs.rename(partial, finalFile)
      partial = null
      files.push(finalFile)
      ctx.setFiles(files)
      ctx.log(`Vídeo final: ${path.basename(finalFile)} (${(long.durationSec / 3600).toFixed(2)} h)`)
    }
    ctx.stage('Terminado', 1)
    return { loopFile, ...(finalFile ? { finalFile } : {}), plan, seam }
  } finally {
    await source.close().catch((e: Error) => logger.warn('render', 'No se pudo cerrar la ventana de render', e.message))
    // Only our own unfinished output is removed; finished files are never touched.
    if (partial) await fs.rm(partial, { force: true })
    if (encoded) await fs.rm(encoded, { force: true })
  }
}
