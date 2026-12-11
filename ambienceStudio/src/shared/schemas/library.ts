import { z } from 'zod'
import { idSchema, relativePathSchema } from './project'

export const LIBRARY_SCHEMA_VERSION = 1

export const libraryKindSchema = z.enum(['image', 'texture', 'video', 'mask', 'sound', 'music', 'preset', 'effect'])
export type LibraryKind = z.infer<typeof libraryKindSchema>

export const LIBRARY_KIND_DIRS: Record<LibraryKind, string> = {
  image: 'images',
  texture: 'textures',
  video: 'videos',
  mask: 'masks',
  sound: 'sounds',
  music: 'music',
  preset: 'presets',
  effect: 'presets/effects',
}

export const LIBRARY_KIND_LABELS: Record<LibraryKind, string> = {
  image: 'Imágenes',
  texture: 'Texturas',
  video: 'Vídeos',
  mask: 'Máscaras',
  sound: 'Sonidos',
  music: 'Música',
  preset: 'Presets',
  effect: 'Efectos',
}

/** File extensions accepted per kind (lowercase, without dot). */
export const LIBRARY_KIND_EXTENSIONS: Record<LibraryKind, string[]> = {
  image: ['png', 'jpg', 'jpeg', 'webp'],
  texture: ['png', 'jpg', 'jpeg', 'webp'],
  mask: ['png'],
  video: ['mp4', 'mov', 'webm', 'mkv'],
  sound: ['wav', 'flac', 'mp3', 'ogg', 'm4a', 'aac', 'aiff', 'aif'],
  music: ['wav', 'flac', 'mp3', 'ogg', 'm4a', 'aac', 'aiff', 'aif'],
  preset: ['json'],
  effect: ['json'],
}

export const DEFAULT_SOUND_CATEGORIES = [
  'Lluvia',
  'Tormentas',
  'Chimeneas',
  'Viento',
  'Bosques',
  'Pájaros',
  'Océano',
  'Ríos',
  'Agua',
  'Ruido blanco',
  'Ruido rosa',
  'Ruido marrón',
  'Ambientes espaciales',
]
export const DEFAULT_MUSIC_CATEGORIES = ['Música Lo-Fi', 'Piano', 'Música ambiental', 'Música medieval']

export const commercialUseSchema = z.enum(['allowed', 'not-allowed', 'attribution', 'unknown'])
export type CommercialUse = z.infer<typeof commercialUseSchema>
export const COMMERCIAL_USE_LABELS: Record<CommercialUse, string> = {
  allowed: 'Permitido',
  attribution: 'Permitido con atribución',
  'not-allowed': 'No permitido',
  unknown: 'Desconocido',
}

export const licenseSchema = z.object({
  license: z.string().max(200).default(''),
  author: z.string().max(200).default(''),
  source: z.string().max(200).default(''),
  url: z.string().max(1000).default(''),
  commercialUse: commercialUseSchema.default('unknown'),
  notes: z.string().max(2000).default(''),
  /** Relative path (inside library/licenses) of an attached license file. */
  licenseFile: relativePathSchema.optional(),
})
export type LicenseInfo = z.infer<typeof licenseSchema>

export const mediaInfoSchema = z.object({
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  durationSec: z.number().nonnegative().optional(),
  fps: z.number().positive().optional(),
  sampleRate: z.number().int().positive().optional(),
  channels: z.number().int().positive().optional(),
  codec: z.string().optional(),
  hasAlpha: z.boolean().optional(),
  /** Videos: the stored file was baked into a seamless loop at import. */
  seamlessLoop: z.boolean().optional(),
  /** Videos: the clip's sound baked into the same loop (FLAC next to the video, relative to the library). */
  audioRelativePath: relativePathSchema.optional(),
})
export type MediaInfo = z.infer<typeof mediaInfoSchema>

export const libraryItemSchema = z.object({
  id: idSchema,
  kind: libraryKindSchema,
  name: z.string().min(1).max(200),
  /** Relative to the library root. */
  relativePath: relativePathSchema,
  originalFileName: z.string().max(300),
  sizeBytes: z.number().int().nonnegative(),
  category: z.string().max(100).default(''),
  tags: z.array(z.string().min(1).max(50)).max(50).default([]),
  favorite: z.boolean().default(false),
  /** Marks procedurally synthesised audio so it is never presented as a real recording. */
  synthetic: z.boolean().default(false),
  media: mediaInfoSchema.default({}),
  /** Set for resources that ship with the app (`resources/library/builtin.json`). */
  builtinId: z.string().max(100).optional(),
  license: licenseSchema.default({
    license: '',
    author: '',
    source: '',
    url: '',
    commercialUse: 'unknown',
    notes: '',
  }),
  importedAt: z.string(),
})
export type LibraryItem = z.infer<typeof libraryItemSchema>

export const libraryIndexSchema = z.object({
  schemaVersion: z.literal(LIBRARY_SCHEMA_VERSION),
  items: z.array(libraryItemSchema),
  /** User-defined categories per kind, in display order. */
  categories: z.partialRecord(libraryKindSchema, z.array(z.string().min(1).max(100))).default({}),
  /** Built-in resources the user deleted: they are not added back on the next start. */
  dismissedBuiltins: z.array(z.string().max(100)).default([]),
})

/** Manifest of the resources that ship with the app; paths are relative to the manifest's folder. */
export const builtinManifestSchema = z.object({
  items: z.array(
    z.object({
      builtinId: z.string().min(1).max(100),
      kind: libraryKindSchema,
      name: z.string().min(1).max(200),
      category: z.string().max(100).default(''),
      tags: z.array(z.string()).default([]),
      relativePath: relativePathSchema,
      /** SHA-256 of the file: recognises a copy the user already has (no duplicate). */
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
      media: mediaInfoSchema,
      license: licenseSchema,
    }),
  ),
})
export type BuiltinManifest = z.infer<typeof builtinManifestSchema>
export type LibraryIndex = z.infer<typeof libraryIndexSchema>

export const libraryItemPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    category: z.string().max(100),
    tags: z.array(z.string().trim().min(1).max(50)).max(50),
    favorite: z.boolean(),
    license: licenseSchema,
  })
  .partial()
export type LibraryItemPatch = z.infer<typeof libraryItemPatchSchema>
