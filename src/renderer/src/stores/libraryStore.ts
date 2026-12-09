import { create } from 'zustand'
import type { LibraryIndex, LibraryItem, LibraryItemPatch, LibraryKind } from '@shared/schemas/library'
import { call } from '@/lib/api'

interface LibraryState {
  index: LibraryIndex | null
  error: string | null
  load: () => Promise<void>
  importFiles: (kind: LibraryKind, category?: string, filePaths?: string[]) => Promise<Awaited<ReturnType<typeof importCall>>>
  update: (id: string, patch: LibraryItemPatch) => Promise<LibraryItem>
  remove: (id: string) => Promise<void>
  addCategory: (kind: LibraryKind, name: string) => Promise<void>
  removeCategory: (kind: LibraryKind, name: string) => Promise<void>
  replaceItem: (item: LibraryItem) => void
}

const importCall = (kind: LibraryKind, category?: string, filePaths?: string[]) =>
  call('library:import', { kind, ...(category ? { category } : {}), ...(filePaths ? { filePaths } : {}) })

export const useLibraryStore = create<LibraryState>((set, get) => ({
  index: null,
  error: null,
  load: async () => {
    try {
      set({ index: await call('library:get'), error: null })
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) })
    }
  },
  importFiles: async (kind, category, filePaths) => {
    const res = await importCall(kind, category, filePaths)
    if (res.imported.length) await get().load()
    return res
  },
  update: async (id, patch) => {
    const item = await call('library:update', { id, patch })
    get().replaceItem(item)
    if (patch.category) await get().load()
    return item
  },
  remove: async (id) => {
    await call('library:delete', { id })
    const index = get().index
    if (index) set({ index: { ...index, items: index.items.filter((i) => i.id !== id) } })
  },
  addCategory: async (kind, name) => set({ index: await call('library:addCategory', { kind, name }) }),
  removeCategory: async (kind, name) => set({ index: await call('library:removeCategory', { kind, name }) }),
  replaceItem: (item) => {
    const index = get().index
    if (index) set({ index: { ...index, items: index.items.map((i) => (i.id === item.id ? item : i)) } })
  },
}))
