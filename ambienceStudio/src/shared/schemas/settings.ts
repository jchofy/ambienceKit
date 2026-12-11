import { z } from 'zod'

export const SETTINGS_SCHEMA_VERSION = 1

export const previewQualitySchema = z.enum(['low', 'medium', 'high', 'full'])
export type PreviewQuality = z.infer<typeof previewQualitySchema>

export const settingsSchema = z.object({
  schemaVersion: z.literal(SETTINGS_SCHEMA_VERSION),
  dataRoot: z.string().min(1),
  /** Empty string = auto-detect. */
  ffmpegPath: z.string().default(''),
  ffprobePath: z.string().default(''),
  codexPath: z.string().default(''),
  exportDir: z.string().default(''),
  maxConcurrentJobs: z.number().int().min(1).max(8).default(1),
  previewQuality: previewQualitySchema.default('medium'),
  lastOpenedProjectId: z.string().optional(),
})
export type Settings = z.infer<typeof settingsSchema>

export const settingsPatchSchema = settingsSchema
  .omit({ schemaVersion: true, lastOpenedProjectId: true })
  .partial()
export type SettingsPatch = z.infer<typeof settingsPatchSchema>

export const toolStatusSchema = z.object({
  available: z.boolean(),
  path: z.string().optional(),
  version: z.string().optional(),
  error: z.string().optional(),
})
export type ToolStatus = z.infer<typeof toolStatusSchema>

export const encoderInfoSchema = z.object({
  name: z.string(),
  codec: z.enum(['h264', 'hevc']),
  hardware: z.boolean(),
  vendor: z.enum(['cpu', 'apple', 'nvidia', 'amd', 'intel', 'other']),
  /** null = listed by ffmpeg but not tested yet. */
  usable: z.boolean().nullable(),
  error: z.string().optional(),
})
export type EncoderInfo = z.infer<typeof encoderInfoSchema>

export const codexStatusSchema = toolStatusSchema.extend({
  /** auth.json exists in CODEX_HOME — contents are never read. */
  authFilePresent: z.boolean(),
  imageGenerationEnabled: z.boolean().nullable(),
})
export type CodexStatus = z.infer<typeof codexStatusSchema>

export const diagnosticsSchema = z.object({
  ffmpeg: toolStatusSchema,
  ffprobe: toolStatusSchema,
  codex: codexStatusSchema,
  encoders: z.array(encoderInfoSchema),
  gpu: z.array(z.string()),
  platform: z.string(),
  arch: z.string(),
  checkedAt: z.string(),
})
export type Diagnostics = z.infer<typeof diagnosticsSchema>
