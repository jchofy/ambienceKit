import { create } from 'zustand'
import type { Settings, SettingsPatch } from '@shared/schemas/settings'
import { call } from '@/lib/api'

export type View = { name: 'dashboard' } | { name: 'editor'; projectId: string } | { name: 'settings' }

interface AppState {
  view: View
  /** View to return to when leaving settings. */
  previousView: View
  settings: Settings | null
  setView: (view: View) => void
  openSettings: () => void
  closeSettings: () => void
  loadSettings: () => Promise<void>
  updateSettings: (patch: SettingsPatch) => Promise<void>
}

export const useAppStore = create<AppState>((set, get) => ({
  view: { name: 'dashboard' },
  previousView: { name: 'dashboard' },
  settings: null,
  setView: (view) => set({ view }),
  openSettings: () => {
    const { view } = get()
    if (view.name !== 'settings') set({ previousView: view, view: { name: 'settings' } })
  },
  closeSettings: () => set({ view: get().previousView }),
  loadSettings: async () => set({ settings: await call('settings:get') }),
  updateSettings: async (patch) => set({ settings: await call('settings:update', patch) }),
}))
