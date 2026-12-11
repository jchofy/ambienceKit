import { Film, Repeat } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { audibleTracks, clipSounds } from '@shared/engine/audioPlan'
import { computeLoopPlan, formatLoopLength, INVISIBLE_ADJUST } from '@shared/engine/loopPlan'
import type { LoopPlan } from '@shared/engine/loopPlan'
import type { ExportSettings, Project } from '@shared/schemas/project'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Input, Label, NativeSelect } from '@/components/ui/input'
import { call, errorMessage } from '@/lib/api'
import { useProjectStore } from '@/stores/projectStore'

const RESOLUTIONS = [
  { label: '4K · 3840×2160', width: 3840, height: 2160 },
  { label: '1440p · 2560×1440', width: 2560, height: 1440 },
  { label: '1080p · 1920×1080', width: 1920, height: 1080 },
]
const FPS = [24, 25, 30, 60]
/** Final length options in hours; 0 = only the master loop. */
const LENGTHS = [0, 1, 2, 3, 4, 8, 10, 12]

/** "1 vídeo · sin ajustes" / "2 vídeos · «Fuego» +0,15 %" */
export function loopSummary(plan: LoopPlan): string {
  if (!plan.videos.length) return 'sin vídeos'
  const count = `${plan.videos.length} ${plan.videos.length === 1 ? 'vídeo' : 'vídeos'}`
  const adjusted = plan.videos.filter((v) => Math.abs(v.rateAdjust - 1) > INVISIBLE_ADJUST)
  if (!adjusted.length) return `${count} · sin ajustes`
  const pct = (v: (typeof adjusted)[number]) => `${v.rateAdjust > 1 ? '+' : ''}${((v.rateAdjust - 1) * 100).toFixed(2).replace('.', ',')} %`
  return `${count} · ${adjusted.map((v) => `«${v.name}» ${pct(v)}`).join(', ')}`
}

function sizeLabel(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1).replace('.', ',')} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`
}

/**
 * Frame rate shared by every visible clip (e.g. 24 for AI fire clips), or null. Exporting at another
 * rate repeats clip frames unevenly (24 → 30 shows one frame in four twice) and the flames judder.
 */
export function clipFrameRate(project: Project, fps: number): number | null {
  const rates = new Set(
    computeLoopPlan(project, fps).videos.map((v) => {
      const a = project.assets.find((x) => x.id === v.assetId)
      return a?.kind === 'video' ? Math.round(a.fps) : 0
    }),
  )
  const [only] = rates
  return rates.size === 1 && only && FPS.includes(only) ? only : null
}

export function ExportDialog({ project, open, onOpenChange }: { project: Project; open: boolean; onOpenChange: (open: boolean) => void }) {
  const patch = useProjectStore((s) => s.patch)
  const flush = useProjectStore((s) => s.flush)
  const clipFps = clipFrameRate(project, project.exportSettings.fps)
  // Automatic: start at the clips' own frame rate so they play smoothly; the user can still change it.
  const [settings, setSettings] = useState<ExportSettings>(() => ({ ...project.exportSettings, fps: clipFps ?? project.exportSettings.fps }))
  const [hours, setHours] = useState(8)
  const [busy, setBusy] = useState(false)
  const plan = useMemo(() => computeLoopPlan(project, settings.fps), [project, settings.fps])
  const res = RESOLUTIONS.find((r) => r.width === settings.resolution.width && r.height === settings.resolution.height)
  const audioTracks = audibleTracks(project).length + clipSounds(project, null).length
  const bytesPerSec = ((settings.bitrateKbps + (audioTracks ? settings.audioBitrateKbps : 0)) * 1000) / 8
  const set = (p: Partial<ExportSettings>) => setSettings((s) => ({ ...s, ...p }))

  const start = async () => {
    setBusy(true)
    try {
      patch({ exportSettings: settings })
      await flush() // the render reads the saved project
      await call('render:start', { projectId: project.id, targetSec: hours * 3600 })
      toast.success('Render en marcha: sigue el progreso en Trabajos')
      onOpenChange(false)
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Exportar vídeo"
        description="Se renderiza un bucle maestro que empalma sin corte y, si quieres, se alarga a la duración final sin volver a codificar."
        className="w-[480px]"
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-2 rounded-md border border-accent/30 bg-accent/10 p-2.5" data-testid="loop-summary">
            <Repeat className="mt-0.5 size-4 shrink-0 text-accent" />
            <div className="text-[11px] leading-snug">
              <p>
                <span className="font-semibold">Bucle: {formatLoopLength(plan.seconds)}</span> · {loopSummary(plan)}
              </p>
              <p className="text-muted">
                {plan.frames} fotogramas · {sizeLabel(bytesPerSec * plan.seconds)}. Su duración se adapta a los vídeos de la escena.
              </p>
              <p className="text-muted" data-testid="export-audio">
                {audioTracks
                  ? `Audio: ${audioTracks} pista(s), AAC ${settings.audioBitrateKbps} kbps. En el vídeo largo el sonido no se repite cada vuelta del bucle.`
                  : 'Sin audio: añade pistas en el panel Audio.'}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="flex flex-col gap-1">
              <Label htmlFor="ex-res">Resolución</Label>
              <NativeSelect
                id="ex-res"
                value={res?.label ?? ''}
                onChange={(e) => {
                  const r = RESOLUTIONS.find((x) => x.label === e.target.value)
                  if (r) set({ resolution: { width: r.width, height: r.height } })
                }}
              >
                {res ? null : <option value="">{`${settings.resolution.width}×${settings.resolution.height}`}</option>}
                {RESOLUTIONS.map((r) => (
                  <option key={r.label}>{r.label}</option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="ex-fps">Fotogramas por segundo</Label>
              <NativeSelect id="ex-fps" value={settings.fps} onChange={(e) => set({ fps: Number(e.target.value) })}>
                {FPS.map((f) => (
                  <option key={f} value={f}>
                    {f} fps{f === clipFps ? ' · como tus vídeos' : ''}
                  </option>
                ))}
              </NativeSelect>
              {clipFps && settings.fps !== clipFps ? (
                <p className="text-[10px] text-warning">Tus vídeos van a {clipFps} fps: a {settings.fps} fps las llamas darán pequeños tirones.</p>
              ) : null}
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="ex-codec">Códec</Label>
              <NativeSelect
                id="ex-codec"
                value={settings.codec}
                onChange={(e) => {
                  const codec = e.target.value as ExportSettings['codec']
                  set({ codec, encoder: 'auto', bitrateKbps: codec === 'hevc' ? 15_000 : 35_000 })
                }}
              >
                <option value="hevc">HEVC (H.265) · para subir</option>
                <option value="h264">H.264 · directo por RTMP</option>
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="ex-rate">Calidad (Mbps)</Label>
              <Input
                id="ex-rate"
                type="number"
                min={1}
                max={200}
                value={settings.bitrateKbps / 1000}
                onChange={(e) => set({ bitrateKbps: Math.round(Math.min(200, Math.max(1, Number(e.target.value) || 1)) * 1000) })}
              />
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="ex-length">Duración final</Label>
            <NativeSelect id="ex-length" value={hours} onChange={(e) => setHours(Number(e.target.value))}>
              {LENGTHS.map((h) => (
                <option key={h} value={h}>
                  {h === 0 ? `Solo el bucle (${formatLoopLength(plan.seconds)}) · para OBS en repetición` : `${h} ${h === 1 ? 'hora' : 'horas'} · para subir a YouTube`}
                </option>
              ))}
            </NativeSelect>
            <p className="text-[10px] text-subtle">
              {hours === 0
                ? 'Se entrega solo el bucle: ponlo en repetición en OBS para emitir sin fin.'
                : `Se entregan el bucle y el vídeo de ${hours} h (≈ ${sizeLabel(bytesPerSec * hours * 3600)}), hecho repitiendo el bucle sin recodificar: tarda minutos.`}
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button onClick={() => onOpenChange(false)}>Cancelar</Button>
            <Button variant="primary" disabled={busy} onClick={() => void start()} data-testid="export-start">
              <Film /> {busy ? 'Iniciando…' : 'Renderizar'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
