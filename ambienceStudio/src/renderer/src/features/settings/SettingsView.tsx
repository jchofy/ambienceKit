import { ArrowLeft, CheckCircle2, CircleDashed, FileText, FolderOpen, RefreshCw, Trash2, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import type { CodexStatus, Diagnostics, EncoderInfo, Settings, ToolStatus } from '@shared/schemas/settings'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/dialog'
import { Input, Label, NativeSelect } from '@/components/ui/input'
import { Badge, Spinner } from '@/components/ui/misc'
import { call, errorMessage } from '@/lib/api'
import { useHotkeys } from '@/lib/hotkeys'
import { formatDate } from '@/lib/utils'
import { useAppStore } from '@/stores/appStore'

type PathKey = 'dataRoot' | 'exportDir' | 'ffmpegPath' | 'ffprobePath' | 'codexPath'

function Card({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-border bg-panel">
      <header className="flex h-9 items-center justify-between border-b border-border px-3">
        <h2 className="text-[12px] font-semibold">{title}</h2>
        <div className="flex gap-1">{actions}</div>
      </header>
      <div className="flex flex-col gap-3 p-3">{children}</div>
    </section>
  )
}

function StatusLine({ status, extra }: { status: ToolStatus | undefined; extra?: ReactNode }) {
  if (!status) return <span className="flex items-center gap-1.5 text-[11px] text-subtle"><CircleDashed className="size-3.5" /> Sin comprobar</span>
  return (
    <div className="flex flex-col gap-0.5 text-[11px]">
      <span className={`flex items-center gap-1.5 ${status.available ? 'text-success' : 'text-danger'}`}>
        {status.available ? <CheckCircle2 className="size-3.5" /> : <XCircle className="size-3.5" />}
        {status.available ? `Disponible${status.version ? ` · ${status.version}` : ''}` : 'No disponible'}
      </span>
      {status.path ? <span className="font-mono text-[10px] text-subtle">{status.path}</span> : null}
      {status.error ? <span className="text-danger/90">{status.error}</span> : null}
      {extra}
    </div>
  )
}

function PathField({
  id,
  label,
  hint,
  value,
  placeholder,
  directory,
  onChange,
}: {
  id: PathKey
  label: string
  hint?: string
  value: string
  placeholder?: string
  directory?: boolean
  onChange: (v: string) => void
}) {
  return (
    <div className="grid grid-cols-[160px_1fr] items-start gap-3">
      <div className="pt-1.5">
        <Label htmlFor={id}>{label}</Label>
        {hint ? <p className="text-[10px] text-subtle">{hint}</p> : null}
      </div>
      <div className="flex gap-1">
        <Input id={id} value={value} placeholder={placeholder} className="font-mono" onChange={(e) => onChange(e.target.value)} />
        {directory ? (
          <Button
            size="icon"
            aria-label={`Elegir ${label}`}
            onClick={async () => {
              const dir = await call('settings:chooseDirectory', { title: label })
              if (dir) onChange(dir)
            }}
          >
            <FolderOpen />
          </Button>
        ) : null}
      </div>
    </div>
  )
}

function EncoderTable({ encoders }: { encoders: EncoderInfo[] }) {
  if (encoders.length === 0) return <p className="text-[11px] text-subtle">Ningún encoder H.264/HEVC detectado.</p>
  return (
    <table className="w-full text-[11px]">
      <thead className="text-left text-subtle">
        <tr>
          <th className="py-1 font-medium">Encoder</th>
          <th className="font-medium">Códec</th>
          <th className="font-medium">Tipo</th>
          <th className="font-medium">Estado</th>
        </tr>
      </thead>
      <tbody>
        {encoders.map((e) => (
          <tr key={e.name} className="border-t border-border" data-testid="encoder-row">
            <td className="py-1.5 font-mono">{e.name}</td>
            <td className="uppercase">{e.codec}</td>
            <td>{e.hardware ? `Hardware (${e.vendor})` : 'CPU'}</td>
            <td>
              {e.usable === null ? (
                <Badge>Sin probar</Badge>
              ) : e.usable ? (
                <Badge tone="success">Funciona</Badge>
              ) : (
                <span title={e.error}>
                  <Badge tone="danger">No utilizable</Badge>
                </span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function SettingsView() {
  const settings = useAppStore((s) => s.settings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const closeSettings = useAppStore((s) => s.closeSettings)
  const [draft, setDraft] = useState<Settings | null>(settings)
  const [diag, setDiag] = useState<Diagnostics | null>(null)
  const [tools, setTools] = useState<{ ffmpeg?: ToolStatus; ffprobe?: ToolStatus; codex?: CodexStatus }>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmCache, setConfirmCache] = useState(false)

  useHotkeys({ escape: closeSettings })
  useEffect(() => setDraft(settings), [settings])

  const runAll = async (testEncoders: boolean) => {
    setBusy(testEncoders ? 'encoders' : 'all')
    try {
      const d = await call('diagnostics:run', { testEncoders })
      setDiag(d)
      setTools({ ffmpeg: d.ffmpeg, ffprobe: d.ffprobe, codex: d.codex })
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  useEffect(() => {
    void runAll(false)
  }, [])

  const check = async (tool: 'ffmpeg' | 'ffprobe' | 'codex') => {
    setBusy(tool)
    try {
      const status = await call('diagnostics:checkTool', { tool })
      setTools((t) => ({ ...t, [tool]: status }))
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  if (!draft || !settings) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner />
      </div>
    )
  }

  const dirty = JSON.stringify(draft) !== JSON.stringify(settings)
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => setDraft({ ...draft, [key]: value })

  const save = async () => {
    try {
      const { schemaVersion: _v, lastOpenedProjectId: _l, ...patch } = draft
      await updateSettings(patch)
      toast.success('Ajustes guardados')
      await runAll(false)
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }

  const checkButton = (tool: 'ffmpeg' | 'ffprobe' | 'codex') => (
    <Button size="sm" disabled={busy !== null} onClick={() => void check(tool)}>
      {busy === tool ? <Spinner className="size-3" /> : <RefreshCw />} Comprobar
    </Button>
  )

  const codex = tools.codex
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border bg-panel px-3">
        <Button variant="ghost" size="icon" onClick={closeSettings} aria-label="Volver">
          <ArrowLeft />
        </Button>
        <span className="text-[13px] font-semibold">Ajustes</span>
        <div className="flex-1" />
        <Button disabled={!dirty} onClick={() => setDraft(settings)}>
          Descartar
        </Button>
        <Button variant="primary" disabled={!dirty} onClick={() => void save()}>
          Guardar cambios
        </Button>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-4xl flex-col gap-4 p-5">
          <Card title="Almacenamiento">
            <PathField
              id="dataRoot"
              label="Directorio de datos"
              hint="Proyectos, biblioteca, caché y logs"
              value={draft.dataRoot}
              directory
              onChange={(v) => set('dataRoot', v)}
            />
            <PathField
              id="exportDir"
              label="Directorio de exportación"
              hint="Vacío = carpeta renders del proyecto"
              value={draft.exportDir}
              directory
              onChange={(v) => set('exportDir', v)}
            />
            <div className="flex gap-2 pl-[172px]">
              <Button size="sm" onClick={() => setConfirmCache(true)}>
                <Trash2 /> Limpiar caché
              </Button>
              <Button size="sm" onClick={() => void call('app:openLogsFolder').catch((e) => toast.error(errorMessage(e)))}>
                <FileText /> Abrir logs
              </Button>
            </div>
          </Card>

          <Card title="FFmpeg" actions={checkButton('ffmpeg')}>
            <PathField id="ffmpegPath" label="Ruta de FFmpeg" hint="Vacío = detección automática" value={draft.ffmpegPath} placeholder="auto" onChange={(v) => set('ffmpegPath', v)} />
            <div className="pl-[172px]">
              <StatusLine status={tools.ffmpeg} />
            </div>
          </Card>

          <Card title="FFprobe" actions={checkButton('ffprobe')}>
            <PathField id="ffprobePath" label="Ruta de FFprobe" hint="Vacío = detección automática" value={draft.ffprobePath} placeholder="auto" onChange={(v) => set('ffprobePath', v)} />
            <div className="pl-[172px]">
              <StatusLine status={tools.ffprobe} />
            </div>
          </Card>

          <Card title="Codex CLI (generación de imágenes)" actions={checkButton('codex')}>
            <PathField id="codexPath" label="Ruta de Codex" hint="Vacío = detección automática" value={draft.codexPath} placeholder="auto" onChange={(v) => set('codexPath', v)} />
            <div className="pl-[172px]">
              <StatusLine
                status={codex}
                extra={
                  codex ? (
                    <div className="mt-1 flex flex-wrap gap-1">
                      <Badge tone={codex.authFilePresent ? 'success' : 'warning'}>
                        {codex.authFilePresent ? 'Sesión iniciada (auth.json presente)' : 'Sin sesión: ejecuta «codex login»'}
                      </Badge>
                      <Badge tone={codex.imageGenerationEnabled ? 'success' : codex.imageGenerationEnabled === false ? 'danger' : 'neutral'}>
                        Generación de imágenes:{' '}
                        {codex.imageGenerationEnabled === null ? 'desconocida' : codex.imageGenerationEnabled ? 'activa' : 'desactivada'}
                      </Badge>
                    </div>
                  ) : null
                }
              />
            </div>
          </Card>

          <Card
            title="Codificación de vídeo"
            actions={
              <Button size="sm" disabled={busy !== null} onClick={() => void runAll(true)}>
                {busy === 'encoders' ? <Spinner className="size-3" /> : <RefreshCw />} Probar encoders
              </Button>
            }
          >
            <p className="text-[11px] text-muted">
              «Probar encoders» codifica fotogramas reales con cada encoder; estar listado en FFmpeg no garantiza que el hardware exista.
            </p>
            {diag ? <EncoderTable encoders={diag.encoders} /> : <Spinner />}
            {diag ? (
              <div className="text-[11px] text-muted">
                <span className="text-subtle">GPU detectada: </span>
                {diag.gpu.length ? diag.gpu.join(', ') : 'no se pudo determinar'}
                <span className="ml-3 text-subtle">Sistema: </span>
                {diag.platform}/{diag.arch}
                <span className="ml-3 text-subtle">Comprobado: </span>
                {formatDate(diag.checkedAt)}
              </div>
            ) : null}
          </Card>

          <Card title="Rendimiento">
            <div className="grid grid-cols-[160px_1fr] items-center gap-3">
              <Label htmlFor="maxJobs">Trabajos simultáneos</Label>
              <Input
                id="maxJobs"
                type="number"
                min={1}
                max={8}
                className="w-24"
                value={draft.maxConcurrentJobs}
                onChange={(e) => set('maxConcurrentJobs', Math.min(8, Math.max(1, Number(e.target.value) || 1)))}
              />
              <Label htmlFor="previewQuality">Calidad de previsualización</Label>
              <NativeSelect
                id="previewQuality"
                className="w-48"
                value={draft.previewQuality}
                onChange={(e) => set('previewQuality', e.target.value as Settings['previewQuality'])}
              >
                <option value="low">Baja (25%)</option>
                <option value="medium">Media (50%)</option>
                <option value="high">Alta (75%)</option>
                <option value="full">Completa (100%)</option>
              </NativeSelect>
            </div>
          </Card>
        </div>
      </main>

      <ConfirmDialog
        open={confirmCache}
        onOpenChange={setConfirmCache}
        title="¿Limpiar caché?"
        description="Se eliminará el contenido de la carpeta cache del directorio de datos. Los proyectos y la biblioteca no se modifican."
        confirmLabel="Limpiar"
        onConfirm={async () => {
          try {
            const { removedEntries } = await call('app:clearCache')
            toast.success(`Caché limpiada (${removedEntries} elementos)`)
          } catch (e) {
            toast.error(errorMessage(e))
          }
        }}
      />
    </div>
  )
}
