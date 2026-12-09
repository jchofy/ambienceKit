import { Loader2 } from 'lucide-react'
import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function Badge({
  tone = 'neutral',
  className,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' }) {
  const tones = {
    neutral: 'bg-raised text-muted border-border',
    accent: 'bg-accent-soft text-accent-hover border-accent/30',
    success: 'bg-success/10 text-success border-success/30',
    warning: 'bg-warning/10 text-warning border-warning/30',
    danger: 'bg-danger/10 text-danger border-danger/30',
  }
  return (
    <span
      className={cn('inline-flex h-[18px] items-center gap-1 rounded border px-1.5 text-[10px] font-medium', tones[tone], className)}
      {...props}
    />
  )
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('size-4 animate-spin text-muted', className)} />
}

export function PanelHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <div className="flex h-8 shrink-0 items-center justify-between border-b border-border bg-panel-2 px-2.5">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">{title}</span>
      <div className="flex items-center gap-0.5">{actions}</div>
    </div>
  )
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
      <div className="text-subtle [&_svg]:size-8">{icon}</div>
      <p className="text-sm font-medium text-fg">{title}</p>
      {children ? <div className="max-w-sm text-xs text-muted">{children}</div> : null}
    </div>
  )
}

/** Marks an area whose functionality lands in a later phase — never a fake control. */
export function PhaseNotice({ phase, children }: { phase: number; children: ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center p-4 text-center text-[11px] text-subtle">
      <span>
        {children} <span className="text-muted">· disponible en fase {phase}</span>
      </span>
    </div>
  )
}
