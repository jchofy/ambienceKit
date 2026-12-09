import { create } from 'zustand'
import type { ImportImagesResult } from '@shared/ipc'
import type { Project, ProjectPatch } from '@shared/schemas/project'
import { call, errorMessage } from '@/lib/api'

const AUTOSAVE_DELAY_MS = 800

export type SaveState = 'saved' | 'pending' | 'saving' | 'error'

interface ProjectState {
  project: Project | null
  loading: boolean
  loadError: string | null
  saveState: SaveState
  saveError: string | null
  open: (id: string) => Promise<void>
  close: () => Promise<void>
  /** Applies a change locally and schedules an autosave. */
  patch: (patch: ProjectPatch) => void
  /** Saves any pending change immediately. */
  flush: () => Promise<void>
  importImages: (filePaths?: string[]) => Promise<ImportImagesResult | null>
}

let pending: ProjectPatch = {}
let timer: ReturnType<typeof setTimeout> | null = null
let inFlight: Promise<void> | null = null

function applyPatch(project: Project, patch: ProjectPatch): Project {
  const { backgroundAssetId, ...rest } = patch
  const next: Project = { ...project, ...rest }
  if (backgroundAssetId !== undefined) next.backgroundAssetId = backgroundAssetId ?? undefined
  return next
}

export const useProjectStore = create<ProjectState>((set, get) => {
  async function save(): Promise<void> {
    if (inFlight) await inFlight
    const project = get().project
    if (!project || Object.keys(pending).length === 0) return
    const toSave = pending
    pending = {}
    set({ saveState: 'saving' })
    inFlight = (async () => {
      try {
        const saved = await call('projects:update', { id: project.id, patch: toSave })
        // Keep edits made while this save was in flight.
        if (get().project?.id === saved.id) {
          set({ project: applyPatch(saved, pending), saveState: Object.keys(pending).length ? 'pending' : 'saved', saveError: null })
        }
      } catch (error) {
        pending = { ...toSave, ...pending }
        set({ saveState: 'error', saveError: errorMessage(error) })
      } finally {
        inFlight = null
      }
    })()
    await inFlight
  }

  return {
    project: null,
    loading: false,
    loadError: null,
    saveState: 'saved',
    saveError: null,

    open: async (id) => {
      await get().flush()
      set({ loading: true, loadError: null })
      try {
        const project = await call('projects:open', { id })
        set({ project, loading: false, saveState: 'saved', saveError: null })
      } catch (error) {
        set({ project: null, loading: false, loadError: errorMessage(error) })
      }
    },

    close: async () => {
      await get().flush()
      set({ project: null })
      await call('projects:close')
    },

    patch: (patch) => {
      const project = get().project
      if (!project) return
      pending = { ...pending, ...patch }
      set({ project: applyPatch(project, patch), saveState: 'pending' })
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        void save()
      }, AUTOSAVE_DELAY_MS)
    },

    flush: async () => {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      await save()
    },

    importImages: async (filePaths) => {
      const project = get().project
      if (!project) return null
      await get().flush()
      const result = await call('assets:importImages', filePaths ? { projectId: project.id, filePaths } : { projectId: project.id })
      if (get().project?.id === project.id) set({ project: result.project })
      return result
    },
  }
})
