import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { copyUnique, uniquePath } from './fsUtils'
import { logger } from './logger'
import { runProcess } from './process'

export const AUDIO_EXT = ['.wav', '.flac', '.mp3', '.ogg', '.m4a', '.aac', '.aiff', '.aif']

/** Sounds shorter than this are kept as one-shots only (no baked loop). */
export const MIN_LOOP_AUDIO_SEC = 6

/** Cross-fade length for a baked audio loop: up to 2 s, never more than a quarter of the sound. */
export function audioLoopFade(durationSec: number): number | null {
  if (durationSec < MIN_LOOP_AUDIO_SEC) return null
  return Math.min(2, durationSec / 4)
}

/**
 * FFmpeg filter that turns a sound of length D into a seamless loop of length D − F: the last F seconds
 * fade out over the first F seconds fading in (equal-power), followed by the middle. Played in a loop,
 * the end of the middle (original D − F) continues into the tail that opens the next repetition.
 */
export function audioLoopFilter(durationSec: number, fadeSec: number): string {
  const D = durationSec.toFixed(6)
  const F = fadeSec.toFixed(6)
  const tailStart = (durationSec - fadeSec).toFixed(6)
  return [
    '[0:a]aformat=sample_fmts=fltp,asplit=3[a][b][c]',
    `[a]atrim=0:${F},asetpts=PTS-STARTPTS,afade=t=in:d=${F}:curve=qsin[head]`,
    `[b]atrim=${tailStart}:${D},asetpts=PTS-STARTPTS,afade=t=out:d=${F}:curve=qsin[tail]`,
    '[head][tail]amix=inputs=2:normalize=0:duration=first[x]',
    `[c]atrim=${F}:${tailStart},asetpts=PTS-STARTPTS[mid]`,
    '[x][mid]concat=n=2:v=0:a=1[out]',
  ].join(';')
}

export interface StoredAudio {
  file: string
  /** Baked seamless loop (FLAC), absent for short sounds or if baking failed. */
  loopFile?: string
}

/** Copies the sound untouched and, when long enough, also stores a baked seamless-loop copy. Never overwrites. */
export async function storeAudio(ffmpeg: string, source: string, destDir: string, durationSec: number): Promise<StoredAudio> {
  await fs.mkdir(destDir, { recursive: true })
  const file = await copyUnique(source, destDir)
  const fade = audioLoopFade(durationSec)
  if (!fade) return { file }
  const loopFile = await uniquePath(destDir, `${path.basename(file, path.extname(file))}-bucle.flac`)
  const res = await runProcess(
    ffmpeg,
    ['-hide_banner', '-nostdin', '-loglevel', 'error', '-n', '-i', file, '-filter_complex', audioLoopFilter(durationSec, fade), '-map', '[out]', '-c:a', 'flac', loopFile],
    { timeoutMs: 10 * 60_000 },
  )
  if (res.code !== 0) {
    await fs.rm(loopFile, { force: true }) // partial output of our own failed encode
    logger.warn('audio', `Bucle sin corte no disponible para ${path.basename(source)}`, res.stderr.trim())
    return { file }
  }
  return { file, loopFile }
}

/**
 * Waveform overview: peak level of `buckets` evenly spaced slices (mono, 4 kHz decode, streamed so
 * hour-long files never sit in memory).
 */
export function audioPeaks(ffmpeg: string, file: string, durationSec: number, buckets = 1000): Promise<number[]> {
  const RATE = 4000
  const total = Math.max(1, Math.round(durationSec * RATE))
  const n = Math.max(1, Math.min(buckets, total))
  const per = total / n
  const peaks = new Array<number>(n).fill(0)
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-i', file, '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'], {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let index = 0
    let carry: Buffer | null = null
    let stderr = ''
    child.stderr.on('data', (c: Buffer) => (stderr = (stderr + c.toString()).slice(-2000)))
    child.stdout.on('data', (chunk: Buffer) => {
      const buf = carry ? Buffer.concat([carry, chunk]) : chunk
      const whole = buf.length - (buf.length % 2)
      for (let o = 0; o < whole; o += 2, index++) {
        const b = Math.min(n - 1, Math.floor(index / per))
        const v = Math.abs(buf.readInt16LE(o)) / 32768
        if (v > peaks[b]!) peaks[b] = v
      }
      carry = whole < buf.length ? buf.subarray(whole) : null
    })
    child.once('error', reject)
    child.once('close', (code) => (code === 0 ? resolve(peaks.map((p) => Math.round(Math.min(1, p) * 1000) / 1000)) : reject(new Error(`FFmpeg: ${stderr.trim()}`))))
  })
}
