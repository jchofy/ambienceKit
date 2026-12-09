import { z } from 'zod'
import { idSchema, projectPatchSchema, relativePathSchema } from './schemas/project'
import type { ImageAsset, Project, ProjectSummary } from './schemas/project'
import { settingsPatchSchema } from './schemas/settings'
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

  'assets:importImages': z.object({
    projectId: idSchema,
    /** Absolute paths from drag & drop. Omitted → main shows an open dialog. */
    filePaths: z.array(z.string().min(1).max(4096)).max(100).optional(),
  }),
  'assets:reveal': z.object({ projectId: idSchema, relativePath: relativePathSchema }),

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

  'assets:importImages': ImportImagesResult
  'assets:reveal': void

  'app:openLogsFolder': void
  'app:clearCache': { removedEntries: number }
  'app:flushDone': void
}

/** Events pushed from main to the renderer. */
export interface MainEvents {
  'app:flushRequest': void
}
export type MainEventName = keyof MainEvents
export const MAIN_EVENT_NAMES: readonly MainEventName[] = ['app:flushRequest']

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
