import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { toast } from 'sonner'
import { DURATION_PRESETS } from '@shared/schemas/project'
import type { ProjectSummary } from '@shared/schemas/project'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Input, Label, NativeSelect } from '@/components/ui/input'
import { errorMessage } from '@/lib/api'

const CUSTOM = 'custom'

export function CreateProjectDialog({
  open,
  onOpenChange,
  onCreate,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreate: (name: string, durationSec: number) => Promise<void>
}) {
  const [name, setName] = useState('')
  const [preset, setPreset] = useState('30')
  const [customMinutes, setCustomMinutes] = useState('20')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) {
      setName('')
      setPreset('30')
      setBusy(false)
    }
  }, [open])

  const durationSec = preset === CUSTOM ? Math.round(Number(customMinutes) * 60) : Number(preset)
  const valid = name.trim().length > 0 && Number.isFinite(durationSec) && durationSec >= 1 && durationSec <= 12 * 3600

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!valid || busy) return
    setBusy(true)
    try {
      await onCreate(name.trim(), durationSec)
      onOpenChange(false)
    } catch (error) {
      toast.error(errorMessage(error))
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Nuevo proyecto" description="Resolución 3840×2160 a 30 fps por defecto; se puede cambiar después.">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor="project-name">Nombre</Label>
            <Input
              id="project-name"
              autoFocus
              value={name}
              maxLength={120}
              placeholder="Rainy Cabin"
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="flex gap-2">
            <div className="flex flex-1 flex-col gap-1">
              <Label htmlFor="project-duration">Duración</Label>
              <NativeSelect id="project-duration" value={preset} onChange={(e) => setPreset(e.target.value)}>
                {DURATION_PRESETS.map((d) => (
                  <option key={d.seconds} value={String(d.seconds)}>
                    {d.label}
                  </option>
                ))}
                <option value={CUSTOM}>Personalizada…</option>
              </NativeSelect>
            </div>
            {preset === CUSTOM ? (
              <div className="flex w-32 flex-col gap-1">
                <Label htmlFor="project-minutes">Minutos</Label>
                <Input
                  id="project-minutes"
                  type="number"
                  min={0.1}
                  max={720}
                  step={0.5}
                  value={customMinutes}
                  onChange={(e) => setCustomMinutes(e.target.value)}
                />
              </div>
            ) : null}
          </div>
          <div className="mt-1 flex justify-end gap-2">
            <Button onClick={() => onOpenChange(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" disabled={!valid || busy}>
              {busy ? 'Creando…' : 'Crear proyecto'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function RenameProjectDialog({
  project,
  onOpenChange,
  onRename,
}: {
  project: ProjectSummary | null
  onOpenChange: (open: boolean) => void
  onRename: (name: string) => Promise<void>
}) {
  const [name, setName] = useState('')
  useEffect(() => {
    if (project) setName(project.name)
  }, [project])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    await onRename(name.trim())
    onOpenChange(false)
  }

  return (
    <Dialog open={project !== null} onOpenChange={onOpenChange}>
      <DialogContent title="Renombrar proyecto">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Input autoFocus value={name} maxLength={120} onChange={(e) => setName(e.target.value)} aria-label="Nombre" />
          <div className="flex justify-end gap-2">
            <Button onClick={() => onOpenChange(false)}>Cancelar</Button>
            <Button type="submit" variant="primary" disabled={!name.trim()}>
              Renombrar
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
