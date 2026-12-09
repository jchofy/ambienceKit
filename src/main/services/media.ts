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
