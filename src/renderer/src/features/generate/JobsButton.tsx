import { CheckCircle2, ChevronDown, ChevronRight, CircleSlash, FolderSearch, ListChecks, Loader2, XCircle } from 'lucide-react'
import { Popover } from 'radix-ui'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { JobState } from '@shared/schemas/jobs'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/misc'
import { Tooltip } from '@/components/ui/tooltip'
import { call, errorMessage } from '@/lib/api'
import { cn } from '@/lib/utils'
import { isActive, useJobsStore } from '@/stores/jobsStore'

function elapsed(job: JobState, now: number): string {
  if (!job.startedAt) return ''
  const end = job.finishedAt ? Date.parse(job.finishedAt) : now
  const s = Math.max(0, Math.round((end - Date.parse(job.startedAt)) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function StatusIcon({ job }: { job: JobState }) {
  if (job.status === 'succeeded') return <CheckCircle2 className="size-3.5 text-success" />
  if (job.status === 'failed') return <XCircle className="size-3.5 text-danger" />
  if (job.status === 'cancelled') return <CircleSlash className="size-3.5 text-subtle" />
  return <Loader2 className="size-3.5 animate-spin text-accent" />
}

function JobRow({ job, now }: { job: JobState; now: number }) {
  const cancel = useJobsStore((s) => s.cancel)
  const [showLogs, setShowLogs] = useState(job.status === 'failed')
  return (
    <div className="border-b border-border p-2.5 last:border-b-0" data-testid="job-row">
      <div className="flex items-start gap-2">
        <StatusIcon job={job} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[11px] font-medium">{job.title}</p>
          <p className="text-[10px] text-muted">
            {job.stage}
            {job.startedAt ? <span className="ml-1.5 font-mono text-subtle">{elapsed(job, now)}</span> : null}
          </p>
        </div>
        {isActive(job) ? (
          <Button size="sm" variant="ghost" onClick={() => void cancel(job.id)}>
            Cancelar
          </Button>
        ) : null}
      </div>
      {isActive(job) ? (
        <div className="mt-2 h-1 overflow-hidden rounded bg-raised">
          {job.progress === null ? (
            <div className="h-full w-1/3 animate-pulse rounded bg-accent/60" />
          ) : (
            <div className="h-full rounded bg-accent transition-all" style={{ width: `${Math.round(job.progress * 100)}%` }} />
          )}
        </div>
      ) : null}
      {job.error ? <p className="mt-1.5 text-[10px] text-danger">{job.error}</p> : null}
      {job.resultFiles?.length ? (
        <Button size="sm" variant="ghost" className="mt-1" onClick={() => void call('jobs:reveal', { id: job.id }).catch((e) => toast.error(errorMessage(e)))}>
          <FolderSearch /> Mostrar en Finder
        </Button>
      ) : null}
      <button
        className="mt-1.5 flex items-center gap-1 text-[10px] text-subtle hover:text-muted"
        onClick={() => setShowLogs((v) => !v)}
      >
        {showLogs ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />} Logs ({job.logs.length})
      </button>
      {showLogs ? (
        <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-bg p-1.5 font-mono text-[10px] leading-snug text-muted select-text">
          {job.logs.map((l) => (
            <div key={`${l.t}-${l.text}`} className={cn(l.level === 'error' && 'text-danger', l.level === 'warn' && 'text-warning')}>
              {l.t.slice(11, 19)} {l.text}
            </div>
          ))}
        </pre>
      ) : null}
    </div>
  )
}

export function JobsButton() {
  const jobs = useJobsStore((s) => s.jobs)
  const clearFinished = useJobsStore((s) => s.clearFinished)
  const active = jobs.filter(isActive).length
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [active])

  return (
    <Popover.Root>
      <Tooltip content="Trabajos en segundo plano">
        <Popover.Trigger asChild>
          <Button variant="ghost" size="sm" aria-label="Trabajos">
            {active ? <Loader2 className="animate-spin text-accent" /> : <ListChecks />}
            Trabajos
            {active ? <Badge tone="accent">{active}</Badge> : null}
          </Button>
        </Popover.Trigger>
      </Tooltip>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={6}
          className="z-50 w-[420px] rounded-lg border border-border-strong bg-panel-2 shadow-2xl"
        >
          <div className="flex h-8 items-center justify-between border-b border-border px-2.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">Trabajos</span>
            <Button size="sm" variant="ghost" disabled={jobs.every(isActive)} onClick={() => void clearFinished()}>
              Limpiar terminados
            </Button>
          </div>
          <div className="max-h-[60vh] overflow-y-auto">
            {jobs.length === 0 ? (
              <p className="p-4 text-center text-[11px] text-subtle">No hay trabajos.</p>
            ) : (
              jobs.map((j) => <JobRow key={j.id} job={j} now={now} />)
            )}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
