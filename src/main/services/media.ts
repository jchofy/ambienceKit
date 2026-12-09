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
