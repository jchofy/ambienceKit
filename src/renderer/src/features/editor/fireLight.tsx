import { Flame, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { defaultParams } from '@shared/engine/registry'
import type { Layer } from '@shared/schemas/layers'
import type { Project } from '@shared/schemas/project'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { call, errorMessage } from '@/lib/api'
import { isActive, useJobsStore } from '@/stores/jobsStore'
import { useProjectStore } from '@/stores/projectStore'

/** The fire-lit version already made for the current background, if any. */
export function litImageForBackground(project: Project) {
  return project.assets.find((a) => a.kind === 'image' && a.litOf && a.litOf === project.backgroundAssetId)
}

/** Whether the layer points at a real fire-lit image (not, e.g., the background itself). */
export function hasLitImage(project: Project, layer: Layer): boolean {
  const asset = project.assets.find((a) => a.id === layer.params.litAssetId)
  return asset?.kind === 'image' && !!asset.litOf
}

/** Params for a new «Luz de chimenea» layer: follows the top video clip and reuses an existing lit image. */
export function fireLightParams(project: Project): Layer['params'] {
  const clip = [...project.layers].reverse().find((l) => l.type === 'video')
  return { ...defaultParams('fireLight'), syncWith: clip?.id ?? '', litAssetId: litImageForBackground(project)?.id ?? '' }
}

/** Starts the Codex job that lights the fireplace; the editor assigns the result to the layer when it finishes. */
export async function startLitVersion(projectId: string, layerId: string): Promise<void> {
  try {
    await useProjectStore.getState().flush() // main reads the saved layer and background
    await call('imageGen:litVersion', { projectId, layerId })
    toast.success('Creando la versión encendida: sigue el progreso en Trabajos')
  } catch (e) {
    toast.error(errorMessage(e))
  }
}

export function useLitJobRunning(layerId: string): boolean {
  return useJobsStore((s) => s.jobs.some((j) => j.assignTo?.layerId === layerId && isActive(j)))
}

export function FireLightDialog({ open, onOpenChange, onConfirm }: { open: boolean; onOpenChange: (open: boolean) => void; onConfirm: () => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Luz de chimenea"
        description="Para saber qué ilumina el fuego, esta capa necesita una versión de tu fondo con la chimenea encendida."
        className="w-[440px]"
      >
        <div className="flex flex-col gap-3 text-[11px] leading-snug">
          <p>
            Se creará con Codex a partir de tu imagen de fondo, como un trabajo (tarda unos minutos). Cuando termine se asignará sola a la
            capa y la luz empezará a parpadear con tu clip de fuego.
          </p>
          <p className="text-subtle">Solo se usa la luz que proyecta el fuego: las llamas de esa imagen no se ven en el vídeo.</p>
          <div className="flex justify-end gap-2">
            <Button onClick={() => onOpenChange(false)}>Cancelar</Button>
            <Button
              variant="primary"
              data-testid="firelight-accept"
              onClick={() => {
                onOpenChange(false)
                onConfirm()
              }}
            >
              <Flame /> Crear y añadir
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Inspector notice while the lit image is missing or being made. */
export function FireLightStatus({ project, layer }: { project: Project; layer: Layer }) {
  const running = useLitJobRunning(layer.id)
  if (hasLitImage(project, layer)) return null
  if (running) {
    return (
      <p className="flex items-center gap-1.5 text-[10px] text-accent">
        <Loader2 className="size-3 animate-spin" /> Creando la versión encendida… se asignará sola al terminar.
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-warning/30 bg-warning/10 p-2">
      <p className="text-[10px] leading-snug text-warning">Falta la versión encendida del fondo: sin ella la capa no ilumina nada.</p>
      <Button size="sm" disabled={!project.backgroundAssetId} onClick={() => void startLitVersion(project.id, layer.id)}>
        <Flame /> Crear versión encendida
      </Button>
    </div>
  )
}
