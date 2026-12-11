import { create } from 'zustand'
import type { ImportImagesResult } from '@shared/ipc'
import type { Layer, Mask } from '@shared/schemas/layers'
import type { AudioMaster, AudioTrack, Project, ProjectPatch } from '@shared/schemas/project'
import { call, errorMessage } from '@/lib/api'

const AUTOSAVE_DELAY_MS = 800

export type SaveState = 'saved' | 'pending' | 'saving' | 'error'

interface SceneSnapshot {
  layers: Layer[]
  masks: Mask[]
  backgroundAssetId: string | undefined
  audioTracks: AudioTrack[]
  audioMaster: AudioMaster
}
const HISTORY_LIMIT = 200
const COALESCE_MS = 600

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
  /** Flushes pending edits, then runs a main-side mutation that returns the updated project. */
  mutate: (fn: (projectId: string) => Promise<Project>) => Promise<Project | null>
  /** Re-reads the project from disk (after main-side changes such as generated images). */
  reload: () => Promise<void>
  /**
   * Undoable scene edit (layers, masks, background). Consecutive edits with the same `coalesce` key
   * within a short window (e.g. dragging a slider) collapse into one history step.
   */
  editScene: (fn: (scene: SceneSnapshot) => Partial<SceneSnapshot>, coalesce?: string) => void
  undo: () => void
  redo: () => void
  canUndo: boolean
  canRedo: boolean
}

let past: SceneSnapshot[] = []
let future: SceneSnapshot[] = []
let lastCoalesce: { key: string; at: number } | null = null

function snapshot(p: Project): SceneSnapshot {
  return { layers: p.layers, masks: p.masks, backgroundAssetId: p.backgroundAssetId, audioTracks: p.audioTracks, audioMaster: p.audioMaster }
}

function restore(s: SceneSnapshot): ProjectPatch {
  return { layers: s.layers, masks: s.masks, backgroundAssetId: s.backgroundAssetId ?? null, audioTracks: s.audioTracks, audioMaster: s.audioMaster }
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

    canUndo: false,
    canRedo: false,

    editScene: (fn, coalesce) => {
      const project = get().project
      if (!project) return
      const before = snapshot(project)
      const changes = fn(before)
      const now = Date.now()
      const merge = coalesce && lastCoalesce && lastCoalesce.key === coalesce && now - lastCoalesce.at < COALESCE_MS
      if (!merge) {
        past = [...past.slice(-(HISTORY_LIMIT - 1)), before]
        future = []
      }
      lastCoalesce = coalesce ? { key: coalesce, at: now } : null
      const patch: ProjectPatch = {}
      if (changes.layers) patch.layers = changes.layers
      if (changes.masks) patch.masks = changes.masks
      if ('backgroundAssetId' in changes) patch.backgroundAssetId = changes.backgroundAssetId ?? null
      if (changes.audioTracks) patch.audioTracks = changes.audioTracks
      if (changes.audioMaster) patch.audioMaster = changes.audioMaster
      get().patch(patch)
      set({ canUndo: past.length > 0, canRedo: false })
    },

    undo: () => {
      const project = get().project
      const prev = past.at(-1)
      if (!project || !prev) return
      past = past.slice(0, -1)
      future = [...future, snapshot(project)]
      lastCoalesce = null
      get().patch({ ...restore(prev) })
      set({ canUndo: past.length > 0, canRedo: true })
    },

    redo: () => {
      const project = get().project
      const next = future.at(-1)
      if (!project || !next) return
      future = future.slice(0, -1)
      past = [...past, snapshot(project)]
      lastCoalesce = null
      get().patch({ ...restore(next) })
      set({ canUndo: true, canRedo: future.length > 0 })
    },

    open: async (id) => {
      await get().flush()
      past = []
      future = []
      lastCoalesce = null
      set({ loading: true, loadError: null, canUndo: false, canRedo: false })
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

    mutate: async (fn) => {
      const project = get().project
      if (!project) return null
      await get().flush()
      const next = await fn(project.id)
      if (get().project?.id === next.id) set({ project: applyPatch(next, pending) })
      return next
    },

    reload: async () => {
      const project = get().project
      if (!project) return
      await get().flush()
      const next = await call('projects:get', { id: project.id })
      if (get().project?.id === next.id) set({ project: applyPatch(next, pending) })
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
