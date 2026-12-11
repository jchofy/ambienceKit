import { useEffect, useState } from 'react'
import type { ParamDef } from '@shared/engine/registry'
import type { Layer, ParamValue } from '@shared/schemas/layers'
import type { Project } from '@shared/schemas/project'
import { NativeSelect } from '@/components/ui/input'
import { cn } from '@/lib/utils'

/** Slider + numeric field. Emits continuously while dragging (callers coalesce history). */
export function NumberSlider({
  value,
  min,
  max,
  step,
  unit,
  onChange,
  id,
}: {
  value: number
  min: number
  max: number
  step: number
  unit?: string
  onChange: (v: number) => void
  id?: string
}) {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(Math.round(value / step) * step === value ? value : +value.toFixed(4))), [value, step])
  const commit = () => {
    const n = Number(text)
    if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)))
    else setText(String(value))
  }
  const pct = ((value - min) / (max - min)) * 100
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1 w-full min-w-0 flex-1 cursor-pointer appearance-none rounded bg-raised accent-[var(--color-accent)]"
        style={{ background: `linear-gradient(to right, var(--color-accent) ${pct}%, var(--color-raised) ${pct}%)` }}
      />
      <input
        className="h-6 w-14 shrink-0 rounded border border-border bg-bg px-1 text-right font-mono text-[10px] focus:border-accent focus:outline-none"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
        aria-label="Valor"
      />
      {unit ? <span className="w-4 text-[10px] text-subtle">{unit}</span> : null}
    </div>
  )
}

export function ParamControl({
  def,
  value,
  layer,
  project,
  onChange,
}: {
  def: ParamDef
  value: ParamValue | undefined
  layer: Layer
  project: Project
  onChange: (v: ParamValue) => void
}) {
  const id = `param-${layer.id}-${def.key}`
  switch (def.kind) {
    case 'number':
      return (
        <NumberSlider
          id={id}
          value={typeof value === 'number' ? value : def.default}
          min={def.min}
          max={def.max}
          step={def.step}
          unit={def.unit}
          onChange={onChange}
        />
      )
    case 'color':
      return (
        <div className="flex items-center gap-1.5">
          <input
            id={id}
            type="color"
            value={typeof value === 'string' ? value : def.default}
            onChange={(e) => onChange(e.target.value)}
            className="h-6 w-10 cursor-pointer rounded border border-border bg-bg"
          />
          <span className="font-mono text-[10px] text-muted">{typeof value === 'string' ? value : def.default}</span>
        </div>
      )
    case 'bool':
      return <input id={id} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
    case 'select':
      return (
        <NativeSelect id={id} value={typeof value === 'string' ? value : def.default} onChange={(e) => onChange(e.target.value)}>
          {def.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </NativeSelect>
      )
    case 'asset': {
      const assets = project.assets.filter(
        (a): a is Exclude<typeof a, { kind: 'audio' }> => a.kind === def.assetKind && (a.kind === 'image' && a.litOf ? !!def.litOnly : !def.litOnly),
      )
      return (
        <NativeSelect id={id} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)}>
          <option value="">— Elegir —</option>
          {assets.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({a.width}×{a.height})
            </option>
          ))}
        </NativeSelect>
      )
    }
    case 'layerRef': {
      const options = project.layers.filter((l) => l.id !== layer.id && def.layerTypes.includes(l.type))
      return (
        <NativeSelect id={id} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)}>
          <option value="">— Ninguna —</option>
          {options.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </NativeSelect>
      )
    }
  }
}

export function ParamRow({ label, hint, htmlFor, children, className }: { label: string; hint?: string; htmlFor?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('grid grid-cols-[88px_minmax(0,1fr)] items-center gap-2', className)} title={hint}>
      <label htmlFor={htmlFor} className="truncate text-[11px] text-muted">
        {label}
      </label>
      {children}
    </div>
  )
}
