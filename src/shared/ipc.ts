import { z } from 'zod'
import { idSchema, projectPatchSchema, relativePathSchema } from './schemas/project'
import type { AudioAsset, ImageAsset, Project, ProjectSummary, VideoAsset } from './schemas/project'
import { scenePromptParamsSchema } from './prompts'
import { libraryItemPatchSchema, libraryKindSchema } from './schemas/library'
import { settingsPatchSchema } from './schemas/settings'
import type { JobState } from './schemas/jobs'
import type { LibraryIndex, LibraryItem } from './schemas/library'
import type { CodexStatus, Diagnostics, EncoderInfo, Settings, ToolStatus } from './schemas/settings'

/**
 * Single source of truth for renderer → main calls.
 * Every channel declares a Zod schema for its input; main validates before running the handler.
 */
export const ipcInputSchemas = {
  'settings:get': z.void(),
  'settings:update': settingsPatchSchema,
  'settings:chooseDirectory': z.object({ title: z.string().max(200) }),

  'diagnostics:run': z.object({ testEncoders: z.boolean() }),
  'diagnostics:checkTool': z.object({ tool: z.enum(['ffmpeg', 'ffprobe', 'codex']) }),
  'diagnostics:testEncoders': z.void(),

  'projects:list': z.void(),
  'projects:create': z.object({
    name: z.string().trim().min(1).max(120),
    durationSec: z.number().min(1).max(12 * 3600),
  }),
  'projects:open': z.object({ id: idSchema }),
  'projects:close': z.void(),
  'projects:update': z.object({ id: idSchema, patch: projectPatchSchema }),
  'projects:duplicate': z.object({ id: idSchema }),
  'projects:rename': z.object({ id: idSchema, name: z.string().trim().min(1).max(120) }),
  'projects:delete': z.object({ id: idSchema }),
  'projects:revealFolder': z.object({ id: idSchema }),
  'projects:lastOpened': z.void(),
  'projects:get': z.object({ id: idSchema }),

  'assets:importImages': z.object({
    projectId: idSchema,
    /** Absolute paths from drag & drop. Omitted → main shows an open dialog. */
    filePaths: z.array(z.string().min(1).max(4096)).max(100).optional(),
  }),
  'assets:reveal': z.object({ projectId: idSchema, relativePath: relativePathSchema }),
  'assets:importVideos': z.object({
    projectId: idSchema,
    filePaths: z.array(z.string().min(1).max(4096)).max(50).optional(),
  }),
  'assets:importAudio': z.object({
    projectId: idSchema,
    filePaths: z.array(z.string().min(1).max(4096)).max(50).optional(),
  }),
  'masks:importPng': z.object({ projectId: idSchema }),
  'assets:exportCopy': z.object({ projectId: idSchema, assetId: idSchema }),
  'assets:copyToClipboard': z.object({ projectId: idSchema, assetId: idSchema }),
  'assets:delete': z.object({ projectId: idSchema, assetId: idSchema }),
  /** Opens a file dialog for the upscaled version and imports it if it is already 3840×2160. */
  'assets:pickUpscaled': z.object({ projectId: idSchema, originalAssetId: idSchema }),
  /** Imports a previously picked file with an explicit conform mode. */
  'assets:importUpscaled': z.object({
    projectId: idSchema,
    originalAssetId: idSchema,
    filePath: z.string().min(1).max(4096),
    mode: z.enum(['exact', 'crop', 'fit']),
  }),

  'imageGen:providers': z.void(),
  'imageGen:start': z.object({
    projectId: idSchema,
    providerId: z.string().max(50),
    prompt: z.string().trim().min(10).max(8000),
    params: scenePromptParamsSchema.optional(),
    variants: z.number().int().min(1).max(4),
  }),

  /** Codex edit of the background with the fireplace lit, assigned to a «Luz de chimenea» layer when done. */
  'imageGen:litVersion': z.object({ projectId: idSchema, layerId: idSchema }),

  'jobs:list': z.void(),
  'jobs:cancel': z.object({ id: idSchema }),
  'jobs:clearFinished': z.void(),
  /** Shows a job's output file in Finder (paths stay in main). */
  'jobs:reveal': z.object({ id: idSchema }),

  /** Renders the master loop and, if `targetSec` is longer, extends it by stream copy. */
  'render:start': z.object({ projectId: idSchema, targetSec: z.number().min(0).max(24 * 3600) }),

  'library:get': z.void(),
  'library:import': z.object({
    kind: libraryKindSchema,
    category: z.string().max(100).optional(),
    filePaths: z.array(z.string().min(1).max(4096)).max(200).optional(),
  }),
  'library:update': z.object({ id: idSchema, patch: libraryItemPatchSchema }),
  'library:delete': z.object({ id: idSchema }),
  'library:reveal': z.object({ id: idSchema }),
  'library:addCategory': z.object({ kind: libraryKindSchema, name: z.string().trim().min(1).max(100) }),
  'library:removeCategory': z.object({ kind: libraryKindSchema, name: z.string().min(1).max(100) }),
  'library:attachLicense': z.object({ id: idSchema }),
  'library:openLicense': z.object({ id: idSchema }),
  'library:addToProject': z.object({ projectId: idSchema, itemId: idSchema }),

  'app:openLogsFolder': z.void(),
  'app:clearCache': z.void(),
  /** Renderer confirms it flushed pending saves after an `app:flushRequest` event. */
  'app:flushDone': z.void(),
} as const

export type IpcChannel = keyof typeof ipcInputSchemas
export type IpcInput<C extends IpcChannel> = z.input<(typeof ipcInputSchemas)[C]>

export interface ImportImagesResult {
  imported: ImageAsset[]
  failed: Array<{ file: string; error: string }>
  project: Project
}

export type PickUpscaledResult =
  | { status: 'cancelled' }
  | { status: 'imported'; project: Project }
  | { status: 'needsDecision'; filePath: string; width: number; height: number }

export interface ImageProviderInfo {
  id: string
  name: string
  available: boolean
  reason?: string
}

export interface IpcOutputs {
  'settings:get': Settings
  'settings:update': Settings
  'settings:chooseDirectory': string | null

  'diagnostics:run': Diagnostics
  'diagnostics:checkTool': ToolStatus | CodexStatus
  'diagnostics:testEncoders': EncoderInfo[]

  'projects:list': ProjectSummary[]
  'projects:create': Project
  'projects:open': Project
  'projects:close': void
  'projects:update': Project
  'projects:duplicate': ProjectSummary
  'projects:rename': ProjectSummary
  'projects:delete': void
  'projects:revealFolder': void
  'projects:lastOpened': string | null
  'projects:get': Project

  'assets:importImages': ImportImagesResult
  'assets:reveal': void
  'assets:importVideos': { imported: VideoAsset[]; failed: Array<{ file: string; error: string }>; project: Project }
  'assets:importAudio': { imported: AudioAsset[]; failed: Array<{ file: string; error: string }>; project: Project }
  'masks:importPng': { relativePath: string; width: number; height: number } | null
  'assets:exportCopy': string | null
  'assets:copyToClipboard': void
  'assets:delete': Project
  'assets:pickUpscaled': PickUpscaledResult
  'assets:importUpscaled': Project

  'imageGen:providers': ImageProviderInfo[]
  'imageGen:start': JobState
  'imageGen:litVersion': JobState

  'jobs:list': JobState[]
  'jobs:cancel': void
  'jobs:clearFinished': void
  'jobs:reveal': void

  'render:start': JobState

  'library:get': LibraryIndex
  'library:import': { imported: LibraryItem[]; failed: Array<{ file: string; error: string }> }
  'library:update': LibraryItem
  'library:delete': void
  'library:reveal': void
  'library:addCategory': LibraryIndex
  'library:removeCategory': LibraryIndex
  'library:attachLicense': LibraryItem | null
  'library:openLicense': void
  'library:addToProject': { project: Project; imported: number; failed: Array<{ file: string; error: string }> }

  'app:openLogsFolder': void
  'app:clearCache': { removedEntries: number }
  'app:flushDone': void
}

/** Events pushed from main to the renderer. */
export interface MainEvents {
  'app:flushRequest': void
  'jobs:update': JobState
}
export type MainEventName = keyof MainEvents
export const MAIN_EVENT_NAMES: readonly MainEventName[] = ['app:flushRequest', 'jobs:update']

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: string }

export type AmbienceApi = {
  invoke<C extends IpcChannel>(
    channel: C,
    ...args: IpcInput<C> extends void | undefined ? [] : [IpcInput<C>]
  ): Promise<IpcResult<IpcOutputs[C]>>
  /** Subscribes to a main → renderer event; returns an unsubscribe function. */
  on<E extends MainEventName>(event: E, listener: (payload: MainEvents[E]) => void): () => void
  /** Absolute path of a dropped File (Electron webUtils). */
  getPathForFile(file: File): string
}

export const MEDIA_PROTOCOL = 'ambience'

/** URL the renderer uses to load a file stored inside a project folder. */
export function projectMediaUrl(projectId: string, relativePath: string, cacheBust?: string): string {
  const encoded = relativePath.split('/').map(encodeURIComponent).join('/')
  const query = cacheBust ? `?v=${encodeURIComponent(cacheBust)}` : ''
  return `${MEDIA_PROTOCOL}://project/${encodeURIComponent(projectId)}/${encoded}${query}`
}

/** URL the renderer uses to load a file stored in the global library. */
export function libraryMediaUrl(relativePath: string): string {
  return `${MEDIA_PROTOCOL}://library/${relativePath.split('/').map(encodeURIComponent).join('/')}`
}
