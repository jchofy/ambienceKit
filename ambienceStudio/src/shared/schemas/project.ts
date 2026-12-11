import { z } from 'zod'
import { layerSchema, maskSchema } from './layers'
import { idSchema, relativePathSchema } from './project-base'

export const PROJECT_SCHEMA_VERSION = 3

export { idSchema, relativePathSchema } from './project-base'

export const resolutionSchema = z.object({
  width: z.number().int().min(16).max(8192),
  height: z.number().int().min(16).max(8192),
})
export type Resolution = z.infer<typeof resolutionSchema>

export const upscaleStatusSchema = z.enum(['none', 'pending', 'done'])
export type UpscaleStatus = z.infer<typeof upscaleStatusSchema>

export const generationInfoSchema = z.object({
  provider: z.string(),
  prompt: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
  /** Provider-side run identifier (Codex thread id). */
  runId: z.string().optional(),
  generatedAt: z.string(),
  /** Index of this image among the variants produced by one run. */
  variantIndex: z.number().int().nonnegative().optional(),
})
export type GenerationInfo = z.infer<typeof generationInfoSchema>

export const imageAssetSchema = z.object({
  id: idSchema,
  kind: z.literal('image'),
  name: z.string().min(1).max(200),
  relativePath: relativePathSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  format: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  importedAt: z.string(),
  source: z.enum(['import', 'generated', 'upscaled', 'library']),
  /** For an upscaled image: id of the original it derives from. */
  upscaledOf: idSchema.optional(),
  /** For an original image: whether its 4K version is still pending. */
  upscaleStatus: upscaleStatusSchema.default('pending'),
  /** For an original image: id of its linked upscaled version. */
  upscaledAssetId: idSchema.optional(),
  /** Present for images created by an ImageProvider. */
  generation: generationInfoSchema.optional(),
  /** Present for images copied from the global library. */
  libraryItemId: idSchema.optional(),
  /** For a fire-lit version (made for a «Luz de chimenea» layer): id of the unlit image it was made from. */
  litOf: idSchema.optional(),
})
export type ImageAsset = z.infer<typeof imageAssetSchema>

export const videoAssetSchema = z.object({
  id: idSchema,
  kind: z.literal('video'),
  name: z.string().min(1).max(200),
  relativePath: relativePathSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  durationSec: z.number().positive(),
  fps: z.number().positive(),
  codec: z.string(),
  hasAlpha: z.boolean().default(false),
  /** Mean brightness (0..1) of every source frame, measured at import; drives light synced to the clip. */
  lumaCurve: z.array(z.number().min(0).max(1)).max(200_000).optional(),
  /** The stored file was baked into a seamless loop at import: the engine adds no extra loop fade. */
  seamlessLoop: z.boolean().optional(),
  /** The clip's own sound, baked into the same loop as the picture (FLAC, same length); absent = silent clip. */
  audioRelativePath: relativePathSchema.optional(),
  /**
   * Background analysed at import: 'black' clips (fire on black) are composited on any backdrop with
   * `solidMatteRelativePath` (logs/embers stay opaque, flames add light). Absent = not analysed yet.
   */
  background: z.enum(['black', 'other']).optional(),
  solidMatteRelativePath: relativePathSchema.optional(),
  sizeBytes: z.number().int().nonnegative(),
  importedAt: z.string(),
  source: z.enum(['import', 'library']),
  libraryItemId: idSchema.optional(),
})
export type VideoAsset = z.infer<typeof videoAssetSchema>

export const audioAssetSchema = z.object({
  id: idSchema,
  kind: z.literal('audio'),
  name: z.string().min(1).max(200),
  /** Untouched copy: one-shot sounds (thunder) play it as is. */
  relativePath: relativePathSchema,
  /** Copy baked into a seamless loop (tail cross-faded into the head) for ambient beds; absent if too short. */
  loopRelativePath: relativePathSchema.optional(),
  /** Length of the original; the baked loop is shorter by its cross-fade. */
  durationSec: z.number().positive(),
  loopDurationSec: z.number().positive().optional(),
  sampleRate: z.number().int().positive(),
  channels: z.number().int().positive(),
  codec: z.string(),
  /** Waveform overview: peak level (0..1) of evenly spaced buckets of the original. */
  peaks: z.array(z.number().min(0).max(1)).max(2000),
  sizeBytes: z.number().int().nonnegative(),
  importedAt: z.string(),
  source: z.enum(['import', 'library']),
  libraryItemId: idSchema.optional(),
})
export type AudioAsset = z.infer<typeof audioAssetSchema>

export const assetSchema = z.discriminatedUnion('kind', [imageAssetSchema, videoAssetSchema, audioAssetSchema])
export type Asset = z.infer<typeof assetSchema>

export type { Layer, Mask } from './layers'

export const audioTrackSchema = z.object({
  id: idSchema,
  name: z.string().min(1).max(120),
  /** ambient = one sound looped for the whole video; thunder = one-shots fired by a lightning layer. */
  type: z.enum(['ambient', 'thunder']),
  /** Ambient: the sound that loops. */
  assetId: z.string().max(64).default(''),
  /** Thunder: pool of sounds; each strike picks one deterministically. */
  assetIds: z.array(idSchema).max(20).default([]),
  /** Thunder: lightning layer whose flashes trigger it. */
  syncWith: z.string().max(64).default(''),
  /** Thunder: 0 = right overhead (instant, sharp), 1 = far away (seconds later, muffled). */
  distance: z.number().min(0).max(1).default(0.4),
  volumeDb: z.number().min(-60).max(12).default(-6),
  pan: z.number().min(-1).max(1).default(0),
  muted: z.boolean().default(false),
  solo: z.boolean().default(false),
  /** Low-pass cut-off in Hz (0 = off): e.g. rain heard from inside the house. */
  lowpassHz: z.number().min(0).max(20_000).default(0),
  highpassHz: z.number().min(0).max(2000).default(0),
  /** Seconds into the sound where playback starts (two tracks with the same sound stay apart). */
  offset: z.number().min(0).max(3600).default(0),
  /** Slow, deterministic swells of volume (0 = steady) so a long bed never sounds static. */
  variation: z.number().min(0).max(1).default(0.25),
  seed: z.number().int().min(0).max(0xffffffff).default(1),
})
export type AudioTrack = z.infer<typeof audioTrackSchema>

export const DEFAULT_AUDIO_MASTER = { volumeDb: 0, fadeInSec: 3, fadeOutSec: 5 }

export const audioMasterSchema = z.object({
  volumeDb: z.number().min(-60).max(12).default(0),
  /** Fades of the final video's audio (the master loop itself has none: it must loop). */
  fadeInSec: z.number().min(0).max(60).default(3),
  fadeOutSec: z.number().min(0).max(60).default(5),
})
export type AudioMaster = z.infer<typeof audioMasterSchema>

export const videoCodecSchema = z.enum(['h264', 'hevc'])
export type VideoCodec = z.infer<typeof videoCodecSchema>

export const exportSettingsSchema = z.object({
  resolution: resolutionSchema,
  fps: z.number().int().min(1).max(120),
  codec: videoCodecSchema,
  encoder: z.string().default('auto'),
  bitrateKbps: z.number().int().min(500).max(200_000),
  gopFrames: z.number().int().min(1).max(1000),
  audioBitrateKbps: z.number().int().min(64).max(512),
  audioSampleRate: z.number().int().default(48_000),
  fileName: z.string().max(200).default(''),
  outputDir: z.string().max(1024).default(''),
})
export type ExportSettings = z.infer<typeof exportSettingsSchema>

export const exportStatusSchema = z.enum(['never', 'rendering', 'done', 'failed'])
export type ExportStatus = z.infer<typeof exportStatusSchema>

export const projectSchema = z.object({
  schemaVersion: z.literal(PROJECT_SCHEMA_VERSION),
  id: idSchema,
  name: z.string().min(1).max(120),
  createdAt: z.string(),
  updatedAt: z.string(),
  durationSec: z.number().min(1).max(12 * 3600),
  resolution: resolutionSchema,
  fps: z.number().int().min(1).max(120),
  seed: z.number().int().min(0).max(0xffffffff),
  backgroundAssetId: idSchema.optional(),
  assets: z.array(assetSchema),
  layers: z.array(layerSchema),
  masks: z.array(maskSchema),
  audioTracks: z.array(audioTrackSchema),
  audioMaster: audioMasterSchema.default(() => ({ ...DEFAULT_AUDIO_MASTER })),
  exportSettings: exportSettingsSchema,
  exportStatus: exportStatusSchema,
  lastExport: z
    .object({
      relativePath: relativePathSchema,
      finishedAt: z.string(),
    })
    .optional(),
  thumbnailRelativePath: relativePathSchema.optional(),
})
export type Project = z.infer<typeof projectSchema>

export const projectSummarySchema = projectSchema
  .pick({
    id: true,
    name: true,
    createdAt: true,
    updatedAt: true,
    durationSec: true,
    resolution: true,
    fps: true,
    exportStatus: true,
    thumbnailRelativePath: true,
  })
  .extend({ thumbnailUrl: z.string().optional() })
export type ProjectSummary = z.infer<typeof projectSummarySchema>

export const DEFAULT_EXPORT_SETTINGS: ExportSettings = {
  resolution: { width: 3840, height: 2160 },
  fps: 30,
  codec: 'hevc',
  encoder: 'auto',
  bitrateKbps: 15_000,
  gopFrames: 60,
  audioBitrateKbps: 192,
  audioSampleRate: 48_000,
  fileName: '',
  outputDir: '',
}

export const DURATION_PRESETS: ReadonlyArray<{ label: string; seconds: number }> = [
  { label: '30 s (prueba)', seconds: 30 },
  { label: '1 min', seconds: 60 },
  { label: '5 min', seconds: 300 },
  { label: '10 min', seconds: 600 },
  { label: '15 min', seconds: 900 },
  { label: '30 min', seconds: 1800 },
  { label: '60 min', seconds: 3600 },
]

/** Fields the renderer may change through `projects:update`. Assets/ids are owned by main. */
export const projectPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    durationSec: z.number().min(1).max(12 * 3600),
    resolution: resolutionSchema,
    fps: z.number().int().min(1).max(120),
    seed: z.number().int().min(0).max(0xffffffff),
    backgroundAssetId: idSchema.nullable(),
    layers: z.array(layerSchema),
    masks: z.array(maskSchema),
    audioTracks: z.array(audioTrackSchema),
    audioMaster: audioMasterSchema,
    exportSettings: exportSettingsSchema,
  })
  .partial()
export type ProjectPatch = z.infer<typeof projectPatchSchema>
