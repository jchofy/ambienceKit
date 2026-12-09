import type { InputHTMLAttributes, LabelHTMLAttributes, SelectHTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        'h-7 w-full rounded-md border border-border bg-bg px-2 text-xs text-fg placeholder:text-subtle focus:border-accent focus:outline-none disabled:opacity-50',
        className,
      )}
      {...props}
    />
  )
}

export function Label({ className, ...props }: LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn('text-[11px] font-medium text-muted', className)} {...props} />
}

/** Native select styled to match; native keeps keyboard and accessibility behaviour for free. */
export function NativeSelect({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'h-7 w-full rounded-md border border-border bg-bg px-1.5 text-xs text-fg focus:border-accent focus:outline-none',
        className,
      )}
      {...props}
    />
  )
}

export function Textarea({ className, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cn(
        'w-full resize-none rounded-md border border-border bg-bg px-2 py-1.5 text-xs text-fg placeholder:text-subtle focus:border-accent focus:outline-none disabled:opacity-50',
        className,
      )}
      {...props}
    />
  )
}
