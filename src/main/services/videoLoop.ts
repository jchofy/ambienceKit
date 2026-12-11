import fs from 'node:fs/promises'
import path from 'node:path'
import { copyUnique, uniquePath } from './fsUtils'
import { logger } from './logger'
import { bakeLoopAudio, bakeSeamlessLoop, countVideoFrames, seamlessLoopPlan } from './media'
import type { SeamlessLoopPlan } from './media'

export interface StoredVideo {
  file: string
  /** True when the stored copy was baked into a seamless loop. */
  seamlessLoop: boolean
  /** The clip's sound baked into the same loop (FLAC), when the source has audio. */
  audioFile?: string
}

/**
 * Stores a video inside `destDir`, baked into a seamless loop when possible (every ambience clip
 * repeats for hours in a live stream). The source file is never modified. Clips that cannot be
 * baked (too short, alpha channel, FFmpeg error) are copied unchanged.
 */
export async function storeLoopVideo(
  tools: { ffmpeg: string; ffprobe: string },
  source: string,
  destDir: string,
  info: { fps: number; hasAlpha?: boolean; hasAudio?: boolean },
): Promise<StoredVideo> {
  if (!info.hasAlpha) {
    try {
      const plan = seamlessLoopPlan(await countVideoFrames(tools.ffprobe, source), info.fps)
      if (plan) {
        await fs.mkdir(destDir, { recursive: true })
        const dest = await uniquePath(destDir, `${path.basename(source, path.extname(source))}.mp4`)
        try {
          await bakeSeamlessLoop(tools.ffmpeg, source, dest, plan, info.fps)
        } catch (error) {
          await fs.rm(dest, { force: true }) // partial output of our own failed encode
          throw error
        }
        const audioFile = info.hasAudio ? await storeLoopAudio(tools.ffmpeg, source, dest, plan, info.fps) : undefined
        return { file: dest, seamlessLoop: true, ...(audioFile ? { audioFile } : {}) }
      }
    } catch (error) {
      logger.warn('video', `Bucle perfecto no disponible para ${path.basename(source)}`, (error as Error).message)
    }
  }
  return { file: await copyUnique(source, destDir), seamlessLoop: false }
}

/**
 * Bakes the sound of `source` into `<video>-sonido.flac` with the loop plan of its baked picture. Best
 * effort: a clip whose sound cannot be baked is still usable without it.
 */
export async function storeLoopAudio(
  ffmpeg: string,
  source: string,
  bakedVideo: string,
  plan: SeamlessLoopPlan,
  fps: number,
): Promise<string | undefined> {
  const dest = await uniquePath(path.dirname(bakedVideo), `${path.basename(bakedVideo, path.extname(bakedVideo))}-sonido.flac`)
  try {
    await bakeLoopAudio(ffmpeg, source, dest, plan, fps)
    return dest
  } catch (error) {
    await fs.rm(dest, { force: true }) // partial output of our own failed encode
    logger.warn('video', `Sonido no disponible para ${path.basename(source)}`, (error as Error).message)
    return undefined
  }
}
