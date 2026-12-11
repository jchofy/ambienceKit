import { z } from 'zod'
import { layerSchema, maskSchema } from './layers'
import { idSchema, relativePathSchema } from './project-base'

export const PROJECT_SCHEMA_VERSION = 2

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

export const assetSchema = z.discriminatedUnion('kind', [imageAssetSchema, videoAssetSchema])
export type Asset = z.infer<typeof assetSchema>

export type { Layer, Mask } from './layers'

export const audioTrackSchema = z.object({
  id: idSchema,
  name: z.string(),
  config: z.record(z.string(), z.unknown()).default({}),
})
export type AudioTrack = z.infer<typeof audioTrackSchema>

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
    exportSettings: exportSettingsSchema,
  })
  .partial()
export type ProjectPatch = z.infer<typeof projectPatchSchema>
