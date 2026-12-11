import path from 'node:path'
import { runProcess } from './process'

export interface ImageProbe {
  width: number
  height: number
  format: string
}

const IMAGE_CODECS: Record<string, string> = { png: 'png', mjpeg: 'jpeg', webp: 'webp' }

/** Validates with ffprobe that `file` is a single still image in a supported format. */
export async function probeImage(ffprobePath: string, file: string): Promise<ImageProbe> {
  const res = await runProcess(
    ffprobePath,
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height', '-of', 'json', file],
    { timeoutMs: 20_000 },
  )
  if (res.code !== 0) throw new Error(`No es una imagen válida (${res.stderr.trim().split('\n')[0] ?? 'ffprobe'})`)
  const json = JSON.parse(res.stdout) as { streams?: Array<{ codec_name?: string; width?: number; height?: number }> }
  const stream = json.streams?.[0]
  const format = stream?.codec_name ? IMAGE_CODECS[stream.codec_name] : undefined
  if (!stream || !format || !stream.width || !stream.height) {
    throw new Error(`Formato no soportado: ${stream?.codec_name ?? 'desconocido'} (se admite PNG, JPEG y WebP)`)
  }
  return { width: stream.width, height: stream.height, format }
}

export const SUPPORTED_IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp']

export function hasImageExtension(file: string): boolean {
  return SUPPORTED_IMAGE_EXTENSIONS.includes(path.extname(file).toLowerCase())
}

/** Writes a 480px-wide JPEG thumbnail of `input` to `output` (overwrites the thumbnail only). */
export async function createThumbnail(ffmpegPath: string, input: string, output: string): Promise<void> {
  const res = await runProcess(
    ffmpegPath,
    ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', '-i', input, '-vf', 'scale=480:-2', '-frames:v', '1', '-q:v', '3', output],
    { timeoutMs: 30_000 },
  )
  if (res.code !== 0) throw new Error(`No se pudo crear la miniatura: ${res.stderr.trim()}`)
}

export interface MediaProbe {
  kind: 'image' | 'video' | 'audio'
  width?: number
  height?: number
  durationSec?: number
  fps?: number
  sampleRate?: number
  channels?: number
  codec?: string
  hasAlpha?: boolean
}

interface FfprobeStream {
  codec_type?: string
  codec_name?: string
  width?: number
  height?: number
  avg_frame_rate?: string
  sample_rate?: string
  channels?: number
  pix_fmt?: string
  duration?: string
  disposition?: { attached_pic?: number }
}

function parseRate(rate: string | undefined): number | undefined {
  if (!rate) return undefined
  const [n, d] = rate.split('/').map(Number)
  if (!n || !d) return undefined
  return Math.round((n / d) * 1000) / 1000
}

const ALPHA_PIX_FMT = /^(rgba|bgra|argb|abgr|ya8|ya16|yuva|gbrap|rgba64|bgra64)/
const hasAlphaChannel = (pixFmt: string | undefined) => ALPHA_PIX_FMT.test(pixFmt ?? '')

const STILL_CODECS = new Set(['png', 'mjpeg', 'webp', 'bmp', 'tiff'])

/** Probes any media file and classifies it as image, video or audio. */
export async function probeMedia(ffprobePath: string, file: string): Promise<MediaProbe> {
  const res = await runProcess(
    ffprobePath,
    ['-v', 'error', '-show_entries', 'stream:format=duration', '-of', 'json', file],
    { timeoutMs: 30_000 },
  )
  if (res.code !== 0) throw new Error(`Archivo multimedia no válido (${res.stderr.trim().split('\n')[0] ?? 'ffprobe'})`)
  const json = JSON.parse(res.stdout) as { streams?: FfprobeStream[]; format?: { duration?: string } }
  const streams = json.streams ?? []
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  const audio = streams.find((s) => s.codec_type === 'audio')
  const duration = json.format?.duration ? Number(json.format.duration) : undefined
  const durationSec = duration !== undefined && Number.isFinite(duration) ? duration : undefined
  if (video && video.codec_name && STILL_CODECS.has(video.codec_name)) {
    return {
      kind: 'image',
      width: video.width,
      height: video.height,
      codec: video.codec_name,
      hasAlpha: hasAlphaChannel(video.pix_fmt),
    }
  }
  if (video) {
    return {
      kind: 'video',
      width: video.width,
      height: video.height,
      fps: parseRate(video.avg_frame_rate),
      durationSec,
      codec: video.codec_name,
      hasAlpha: hasAlphaChannel(video.pix_fmt),
      ...(audio ? { sampleRate: Number(audio.sample_rate) || undefined, channels: audio.channels } : {}),
    }
  }
  if (audio) {
    return {
      kind: 'audio',
      durationSec,
      sampleRate: Number(audio.sample_rate) || undefined,
      channels: audio.channels,
      codec: audio.codec_name,
    }
  }
  throw new Error('No se encontraron pistas de audio ni de vídeo')
}

export const UHD = { width: 3840, height: 2160 } as const
export type FitMode = 'crop' | 'fit'

/**
 * Produces an exact 3840×2160 PNG without distorting the image:
 * crop = scale to cover and centre-crop; fit = scale to contain and pad with black.
 * `-n` guarantees an existing file is never overwritten.
 */
export async function conformTo4k(ffmpegPath: string, input: string, output: string, mode: FitMode): Promise<void> {
  const { width: W, height: H } = UHD
  const filter =
    mode === 'crop'
      ? `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H}`
      : `scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black`
  const res = await runProcess(
    ffmpegPath,
    ['-hide_banner', '-nostdin', '-loglevel', 'error', '-n', '-i', input, '-vf', `${filter},setsar=1`, '-frames:v', '1', output],
    { timeoutMs: 120_000 },
  )
  if (res.code !== 0) throw new Error(`No se pudo ajustar la imagen a 4K: ${res.stderr.trim()}`)
}

/**
 * Mean brightness of every frame (0..1), decoded at 32×18 grey: cheap even for 4K clips.
 * Used to drive lighting that follows a real fire clip, deterministically.
 */
export async function measureLumaCurve(ffmpegPath: string, file: string): Promise<number[]> {
  const W = 32
  const H = 18
  const { spawn } = await import('node:child_process')
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, ['-v', 'error', '-nostdin', '-i', file, '-an', '-vf', `scale=${W}:${H},format=gray`, '-f', 'rawvideo', '-'], {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const chunks: Buffer[] = []
    let err = ''
    child.stdout.on('data', (c: Buffer) => chunks.push(c))
    child.stderr.on('data', (c: Buffer) => (err += c.toString()))
    const timer = setTimeout(() => child.kill('SIGKILL'), 300_000)
    child.once('error', reject)
    child.once('close', (code) => {
      clearTimeout(timer)
      if (code !== 0) return reject(new Error(`No se pudo analizar el brillo del vídeo: ${err.trim()}`))
      const buf = Buffer.concat(chunks)
      const frame = W * H
      const curve: number[] = []
      for (let off = 0; off + frame <= buf.length; off += frame) {
        let sum = 0
        for (let i = off; i < off + frame; i++) sum += buf[i]!
        curve.push(Math.round((sum / frame / 255) * 10000) / 10000)
      }
      resolve(curve)
    })
  })
}

/** Exact number of video frames (decodes the stream headers only, never guesses from duration × fps). */
export async function countVideoFrames(ffprobePath: string, file: string): Promise<number> {
  const res = await runProcess(
    ffprobePath,
    ['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file],
    { timeoutMs: 120_000 },
  )
  const frames = Number.parseInt(res.stdout.trim(), 10)
  if (res.code !== 0 || !Number.isFinite(frames) || frames <= 0) throw new Error(`No se pudieron contar los fotogramas: ${res.stderr.trim()}`)
  return frames
}

export interface SeamlessLoopPlan {
  /** Frames [0, fadeFrames) are blended over the tail; the output starts at frame fadeFrames. */
  fadeFrames: number
  /** First discarded frame: AI clips "snap" onto their end image in the last fraction of a second. */
  endFrame: number
  /** Length of the baked loop in frames (endFrame − fadeFrames). */
  outputFrames: number
}

/**
 * Seamless-loop recipe: drop the last ~0.25 s, then dissolve the tail into the head over ~1.5 s.
 * The output ends on the frame right before its own first frame, so a player that wraps around
 * never shows a duplicated or jumping frame. Returns null when the clip is too short (< ~2 s).
 */
export function seamlessLoopPlan(frames: number, fps: number): SeamlessLoopPlan | null {
  const trim = Math.round(0.25 * fps)
  const endFrame = frames - trim
  const fadeFrames = Math.min(Math.round(1.5 * fps), Math.floor(endFrame / 4))
  if (endFrame < 2 * fps || fadeFrames < Math.round(0.25 * fps)) return null
  return { fadeFrames, endFrame, outputFrames: endFrame - fadeFrames }
}

/**
 * Writes `output` as a seamless loop of `input` (H.264 high quality, picture only: the sound is baked
 * separately by `bakeLoopAudio`). `-n` guarantees an existing file is never overwritten.
 */
export async function bakeSeamlessLoop(
  ffmpegPath: string,
  input: string,
  output: string,
  plan: SeamlessLoopPlan,
  fps: number,
): Promise<void> {
  const { fadeFrames: f, endFrame: e } = plan
  const filter =
    `[0:v]split[x][y];` +
    `[x]trim=start_frame=${f}:end_frame=${e},setpts=PTS-STARTPTS[a];` +
    `[y]trim=start_frame=0:end_frame=${f},setpts=PTS-STARTPTS[b];` +
    `[a][b]xfade=transition=fade:duration=${(f / fps).toFixed(6)}:offset=${((e - 2 * f) / fps).toFixed(6)},format=yuv420p[v]`
  const res = await runProcess(
    ffmpegPath,
    ['-hide_banner', '-nostdin', '-loglevel', 'error', '-n', '-i', input, '-filter_complex', filter, '-map', '[v]', '-an',
      '-c:v', 'libx264', '-crf', '14', '-preset', 'slow', '-movflags', '+faststart', '-r', String(fps), output],
    { timeoutMs: 1_800_000 },
  )
  if (res.code !== 0) throw new Error(`No se pudo crear el bucle perfecto: ${res.stderr.trim()}`)
}

/**
 * The clip's sound baked with the same plan as its picture: original seconds [F, E) with the last F seconds
 * cross-faded (equal power) into the head [0, F), so it lasts exactly as long as the baked video and loops
 * with it. Stored as FLAC next to the video: AAC inside the MP4 pads its last frame with silence, which
 * would be a micro-cut every few seconds.
 */
export async function bakeLoopAudio(ffmpegPath: string, input: string, output: string, plan: SeamlessLoopPlan, fps: number): Promise<void> {
  const F = (plan.fadeFrames / fps).toFixed(6)
  const E = (plan.endFrame / fps).toFixed(6)
  const filter =
    `[0:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asplit[x][y];` +
    `[x]atrim=start=${F}:end=${E},asetpts=PTS-STARTPTS[a];` +
    `[y]atrim=start=0:end=${F},asetpts=PTS-STARTPTS[b];` +
    `[a][b]acrossfade=d=${F}:c1=qsin:c2=qsin[out]`
  const res = await runProcess(
    ffmpegPath,
    ['-hide_banner', '-nostdin', '-loglevel', 'error', '-n', '-i', input, '-filter_complex', filter, '-map', '[out]', '-c:a', 'flac', output],
    { timeoutMs: 600_000 },
  )
  if (res.code !== 0) throw new Error(`No se pudo preparar el sonido del clip: ${res.stderr.trim()}`)
}

export interface SolidMatteResult {
  /** The clip sits on pure black (fire/smoke elements): it can be composited on any backdrop. */
  blackBackground: boolean
}

/** Square max-filter (separable): grows `true` regions by `r` pixels. */
function dilate(src: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const tmp = new Uint8Array(w * h)
  const out = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r) && !v; k++) v = src[y * w + k]!
      tmp[y * w + x] = v
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r) && !v; k++) v = tmp[k * w + x]!
      out[y * w + x] = v
    }
  }
  return out
}

/**
 * Pure: from the per-pixel minimum/maximum brightness over the whole clip, decides whether the clip is
 * on a black background and builds the matte of what is always there and steady (logs, embers).
 * Flames come and go or flicker strongly, so they stay out of it. Holes enclosed by the pile (charred wood is as dark as the background) are
 * filled, so the backdrop never shows through the logs.
 */
export function solidMatteFromRange(min: Uint8Array, max: Uint8Array, w: number, h: number): { blackBackground: boolean; matte: Uint8Array } {
  const BLACK = 4
  let border = 0
  let borderBlack = 0
  let black = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = min[y * w + x]!
      if (v <= BLACK) black++
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
        border++
        if (v <= BLACK) borderBlack++
      }
    }
  }
  const blackBackground = borderBlack / border >= 0.98 && black / (w * h) >= 0.4
  let solid = new Uint8Array(w * h)
  // Steady = never black and a small brightness range; a flame that is "always there" still flickers.
  for (let i = 0; i < solid.length; i++) solid[i] = min[i]! > 3 && max[i]! - min[i]! < 80 ? 1 : 0
  // Morphological closing bridges thin dark cracks between logs.
  const r = Math.max(1, Math.round(w / 120))
  const grown = dilate(solid, w, h, r)
  const inv = new Uint8Array(w * h)
  for (let i = 0; i < inv.length; i++) inv[i] = grown[i] ? 0 : 1
  const shrunkInv = dilate(inv, w, h, r)
  solid = new Uint8Array(w * h)
  for (let i = 0; i < solid.length; i++) solid[i] = shrunkInv[i] ? 0 : 1
  // Flood the background from the frame border; everything it cannot reach is part of the pile.
  const outside = new Uint8Array(w * h)
  const stack: number[] = []
  const push = (i: number) => {
    if (!solid[i] && !outside[i]) {
      outside[i] = 1
      stack.push(i)
    }
  }
  for (let x = 0; x < w; x++) {
    push(x)
    push((h - 1) * w + x)
  }
  for (let y = 0; y < h; y++) {
    push(y * w)
    push(y * w + w - 1)
  }
  while (stack.length) {
    const i = stack.pop()!
    const x = i % w
    if (x > 0) push(i - 1)
    if (x < w - 1) push(i + 1)
    if (i >= w) push(i - w)
    if (i < w * (h - 1)) push(i + w)
  }
  const matte = new Uint8Array(w * h)
  for (let i = 0; i < matte.length; i++) matte[i] = outside[i] ? 0 : 255
  return { blackBackground, matte }
}

/**
 * Analyses a clip and, when it sits on a black background, writes `output` (greyscale PNG) with the
 * matte of its solid parts. `-n`: never overwrites. Returns whether the clip is on black.
 */
export async function buildSolidMatte(ffmpegPath: string, info: { width: number; height: number }, file: string, output: string): Promise<SolidMatteResult> {
  const W = Math.min(512, info.width) & ~1
  const H = Math.max(2, Math.round((W * info.height) / info.width) & ~1)
  const { spawn } = await import('node:child_process')
  const { min, max } = await new Promise<{ min: Uint8Array; max: Uint8Array }>((resolve, reject) => {
    const child = spawn(ffmpegPath, ['-v', 'error', '-nostdin', '-i', file, '-an', '-vf', `scale=${W}:${H},format=gray`, '-f', 'rawvideo', '-'], {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const acc = new Uint8Array(W * H).fill(255)
    const top = new Uint8Array(W * H)
    let carry = Buffer.alloc(0)
    let frames = 0
    let err = ''
    child.stdout.on('data', (chunk: Buffer) => {
      const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk
      const frame = W * H
      let off = 0
      for (; off + frame <= buf.length; off += frame, frames++) {
        for (let i = 0; i < frame; i++) {
          const v = buf[off + i]!
          if (v < acc[i]!) acc[i] = v
          if (v > top[i]!) top[i] = v
        }
      }
      carry = Buffer.from(buf.subarray(off))
    })
    child.stderr.on('data', (c: Buffer) => (err += c.toString()))
    const timer = setTimeout(() => child.kill('SIGKILL'), 600_000)
    child.once('error', reject)
    child.once('close', (code) => {
      clearTimeout(timer)
      if (code !== 0 || frames === 0) return reject(new Error(`No se pudo analizar el fondo del vídeo: ${err.trim()}`))
      resolve({ min: acc, max: top })
    })
  })
  const { blackBackground, matte } = solidMatteFromRange(min, max, W, H)
  if (!blackBackground) return { blackBackground }
  await new Promise<void>((resolve, reject) => {
    const sigma = Math.max(0.8, W / 300).toFixed(2)
    const child = spawn(
      ffmpegPath,
      ['-v', 'error', '-n', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${W}x${H}`, '-i', '-', '-vf', `gblur=sigma=${sigma}`, '-frames:v', '1', output],
      { shell: false, stdio: ['pipe', 'ignore', 'pipe'] },
    )
    let err = ''
    child.stderr.on('data', (c: Buffer) => (err += c.toString()))
    child.once('error', reject)
    child.once('close', (code) => (code === 0 ? resolve() : reject(new Error(`No se pudo guardar la máscara: ${err.trim()}`))))
    child.stdin.end(Buffer.from(matte))
  })
  return { blackBackground }
}
