import { Crop, Maximize2, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'

export interface UpscaleDecision {
  filePath: string
  width: number
  height: number
}

const W = 3840
const H = 2160

/** Shown when the picked "4K" file is not exactly 3840×2160: explicit crop / fit / cancel, never stretch. */
export function UpscaleDecisionDialog({
  decision,
  onChoose,
  onCancel,
}: {
  decision: UpscaleDecision | null
  onChoose: (mode: 'crop' | 'fit') => void
  onCancel: () => void
}) {
  if (!decision) return <Dialog open={false} />
  const { width, height } = decision
  const ratio = width / height
  const target = W / H
  const smaller = width < W || height < H
  // Fraction of the image kept by "crop" and fraction of the frame filled by "fit".
  const kept = ratio > target ? target / ratio : ratio / target
  const fileName = decision.filePath.split(/[\\/]/).pop()

  return (
    <Dialog open onOpenChange={(o) => !o && onCancel()}>
      <DialogContent title="La imagen no mide 3840×2160" className="w-[520px]">
        <div className="flex flex-col gap-3 text-xs">
          <p className="text-muted">
            <span className="font-mono text-fg">{fileName}</span> mide{' '}
            <span className="font-mono text-fg">
              {width}×{height}
            </span>{' '}
            (relación {ratio.toFixed(3)}:1; 4K es 1.778:1). Elige cómo adaptarla. La imagen nunca se deforma y el original
            no se modifica.
          </p>
          {smaller ? (
            <div className="flex gap-2 rounded-md border border-warning/30 bg-warning/10 p-2 text-[11px] text-warning">
              <TriangleAlert className="size-3.5 shrink-0" />
              Es más pequeña que 4K: se ampliará con Lanczos y perderá nitidez. Lo ideal es volver a escalarla con tu herramienta
              a 3840×2160 o más.
            </div>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            <button
              className="flex flex-col gap-1.5 rounded-md border border-border p-3 text-left hover:border-accent hover:bg-accent-soft"
              onClick={() => onChoose('crop')}
            >
              <span className="flex items-center gap-1.5 font-medium">
                <Crop className="size-3.5" /> Recortar
              </span>
              <span className="text-[11px] text-muted">
                Escala hasta cubrir 3840×2160 y recorta el centro. Se conserva el {Math.round(kept * 100)}% de la imagen.
              </span>
            </button>
            <button
              className="flex flex-col gap-1.5 rounded-md border border-border p-3 text-left hover:border-accent hover:bg-accent-soft"
              onClick={() => onChoose('fit')}
            >
              <span className="flex items-center gap-1.5 font-medium">
                <Maximize2 className="size-3.5" /> Ajustar
              </span>
              <span className="text-[11px] text-muted">
                Escala hasta caber entera y rellena con negro. La imagen ocupa el {Math.round(kept * 100)}% del encuadre.
              </span>
            </button>
          </div>
          <div className="flex justify-end">
            <Button onClick={onCancel}>Cancelar</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
