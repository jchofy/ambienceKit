import { randomUUID } from 'node:crypto'
import type { JobLogLine, JobState } from '@shared/schemas/jobs'
import { MAX_JOB_LOG_LINES } from '@shared/schemas/jobs'
import { logger, redactSecrets } from './logger'

export class JobCancelledError extends Error {
  constructor() {
    super('Cancelado por el usuario')
  }
}

export interface JobContext {
  signal: AbortSignal
  log: (text: string, level?: JobLogLine['level']) => void
  stage: (stage: string, progress?: number | null) => void
  setResult: (assetIds: string[]) => void
  setFiles: (files: string[]) => void
}

type Runner = (ctx: JobContext) => Promise<void>

interface Entry {
  state: JobState
  controller: AbortController
  runner: Runner
}

const MAX_FINISHED = 50
const EMIT_INTERVAL_MS = 150

/** Background job queue with a concurrency limit, cancellation and throttled progress events. */
export class JobManager {
  private jobs = new Map<string, Entry>()
  private running = 0
  private emitTimers = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(
    private readonly maxConcurrent: () => number,
    private readonly emit: (state: JobState) => void,
  ) {}

  list(): JobState[] {
    return [...this.jobs.values()].map((e) => e.state).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  get(id: string): JobState | undefined {
    return this.jobs.get(id)?.state
  }

  enqueue(init: Pick<JobState, 'kind' | 'title' | 'projectId' | 'assignTo'>, runner: Runner): JobState {
    const state: JobState = {
      ...init,
      id: randomUUID(),
      status: 'queued',
      stage: 'En cola',
      progress: null,
      createdAt: new Date().toISOString(),
      logs: [],
      resultAssetIds: [],
    }
    this.jobs.set(state.id, { state, controller: new AbortController(), runner })
    this.prune()
    this.flushEmit(state.id)
    this.pump()
    return state
  }

  cancel(id: string): void {
    const entry = this.jobs.get(id)
    if (!entry) throw new Error('Trabajo no encontrado')
    if (entry.state.status === 'queued') {
      this.finish(entry, 'cancelled', 'Cancelado antes de empezar')
    } else if (entry.state.status === 'running') {
      entry.state.stage = 'Cancelando…'
      entry.controller.abort()
      this.scheduleEmit(id)
    }
  }

  clearFinished(): void {
    for (const [id, e] of this.jobs) if (!['queued', 'running'].includes(e.state.status)) this.jobs.delete(id)
  }

  /** Resolves when the job reaches a final state (used by tests). */
  async waitFor(id: string, pollMs = 50): Promise<JobState> {
    for (;;) {
      const s = this.jobs.get(id)?.state
      if (!s) throw new Error('Trabajo no encontrado')
      if (!['queued', 'running'].includes(s.status)) return s
      await new Promise((r) => setTimeout(r, pollMs))
    }
  }

  private pump(): void {
    for (const entry of [...this.jobs.values()].reverse()) {
      if (this.running >= this.maxConcurrent()) return
      if (entry.state.status === 'queued') void this.run(entry)
    }
  }

  private async run(entry: Entry): Promise<void> {
    const { state, controller } = entry
    this.running++
    state.status = 'running'
    state.startedAt = new Date().toISOString()
    state.stage = 'Iniciando'
    this.scheduleEmit(state.id)
    const ctx: JobContext = {
      signal: controller.signal,
      log: (text, level = 'info') => {
        for (const line of redactSecrets(text).split('\n')) {
          if (!line.trim()) continue
          state.logs.push({ t: new Date().toISOString(), level, text: line })
        }
        if (state.logs.length > MAX_JOB_LOG_LINES) state.logs.splice(0, state.logs.length - MAX_JOB_LOG_LINES)
        this.scheduleEmit(state.id)
      },
      stage: (stage, progress) => {
        state.stage = stage
        if (progress !== undefined) state.progress = progress
        this.scheduleEmit(state.id)
      },
      setResult: (ids) => {
        state.resultAssetIds = ids
      },
      setFiles: (files) => {
        state.resultFiles = files
        this.scheduleEmit(state.id)
      },
    }
    try {
      await entry.runner(ctx)
      if (controller.signal.aborted) throw new JobCancelledError()
      this.finish(entry, 'succeeded', 'Completado')
    } catch (error) {
      if (controller.signal.aborted || error instanceof JobCancelledError) {
        this.finish(entry, 'cancelled', 'Cancelado')
      } else {
        const message = redactSecrets((error as Error).message || String(error))
        state.error = message
        ctx.log(message, 'error')
        logger.error('jobs', `${state.title} falló`, message)
        this.finish(entry, 'failed', 'Error')
      }
    } finally {
      this.running--
      this.pump()
    }
  }

  private finish(entry: Entry, status: JobState['status'], stage: string): void {
    entry.state.status = status
    entry.state.stage = stage
    entry.state.finishedAt = new Date().toISOString()
    if (status === 'succeeded') entry.state.progress = 1
    this.flushEmit(entry.state.id)
  }

  private scheduleEmit(id: string): void {
    if (this.emitTimers.has(id)) return
    this.emitTimers.set(
      id,
      setTimeout(() => this.flushEmit(id), EMIT_INTERVAL_MS),
    )
  }

  private flushEmit(id: string): void {
    const timer = this.emitTimers.get(id)
    if (timer) clearTimeout(timer)
    this.emitTimers.delete(id)
    const entry = this.jobs.get(id)
    if (entry) this.emit(structuredClone(entry.state))
  }

  private prune(): void {
    const finished = this.list().filter((s) => !['queued', 'running'].includes(s.status))
    for (const s of finished.slice(MAX_FINISHED)) this.jobs.delete(s.id)
  }
}
