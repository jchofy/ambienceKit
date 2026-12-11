import { z } from 'zod'

export const jobStatusSchema = z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled'])
export type JobStatus = z.infer<typeof jobStatusSchema>

export interface JobLogLine {
  t: string
  level: 'info' | 'warn' | 'error'
  text: string
}

export interface JobState {
  id: string
  kind: 'image-generation' | 'render'
  title: string
  projectId: string
  status: JobStatus
  /** Short human-readable description of the current step. */
  stage: string
  /** 0..1 when measurable, null when indeterminate. */
  progress: number | null
  createdAt: string
  startedAt?: string
  finishedAt?: string
  error?: string
  logs: JobLogLine[]
  /** Ids of project assets produced by the job. */
  resultAssetIds: string[]
  /** Absolute paths of files produced by the job (render outputs), revealed via `jobs:reveal`. */
  resultFiles?: string[]
  /** On success, the renderer sets this layer param to the first result asset. */
  assignTo?: { layerId: string; param: string }
}

export const MAX_JOB_LOG_LINES = 300
