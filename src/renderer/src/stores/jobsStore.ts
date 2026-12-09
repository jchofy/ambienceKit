import { create } from 'zustand'
import type { JobState } from '@shared/schemas/jobs'
import { call } from '@/lib/api'

interface JobsState {
  jobs: JobState[]
  init: () => () => void
  cancel: (id: string) => Promise<void>
  clearFinished: () => Promise<void>
}

type Listener = (job: JobState, previous: JobState | undefined) => void
const listeners = new Set<Listener>()

/** Subscribe to job transitions (e.g. to reload the project when a generation finishes). */
export function onJobUpdate(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const isActive = (j: JobState) => j.status === 'queued' || j.status === 'running'

export const useJobsStore = create<JobsState>((set, get) => ({
  jobs: [],
  init: () => {
    void call('jobs:list').then((jobs) => set({ jobs }))
    return window.ambience.on('jobs:update', (job) => {
      const previous = get().jobs.find((j) => j.id === job.id)
      const others = get().jobs.filter((j) => j.id !== job.id)
      set({ jobs: [job, ...others].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) })
      for (const l of listeners) l(job, previous)
    })
  },
  cancel: (id) => call('jobs:cancel', { id }),
  clearFinished: async () => {
    await call('jobs:clearFinished')
    set({ jobs: get().jobs.filter(isActive) })
  },
}))
