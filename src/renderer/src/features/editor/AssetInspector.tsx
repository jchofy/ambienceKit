import { ClipboardCopy, Download, FolderSearch, ImageUp, Sparkles, Trash2, Wallpaper } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import type { ImageAsset } from '@shared/schemas/project'
import { scenePromptParamsSchema } from '@shared/prompts'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/dialog'
import { Badge, Spinner } from '@/components/ui/misc'
import { call, errorMessage } from '@/lib/api'
import { formatBytes, formatDate } from '@/lib/utils'
import { useProjectStore } from '@/stores/projectStore'
import type { GenerateSeed } from '@/features/generate/GenerateDialog'
import { upscaleBadge } from './AssetPanel'
import { InspectorRow, InspectorSection } from './InspectorParts'
import { UpscaleDecisionDialog } from './UpscaleDecisionDialog'
import type { UpscaleDecision } from './UpscaleDecisionDialog'

const SOURCE_LABEL: Record<ImageAsset['source'], string> = {
  import: 'Importada',
  generated: 'Generada',
  upscaled: 'Versión 4K',
  library: 'Biblioteca',
}

export function AssetInspector({ asset, onGenerateVariants }: { asset: ImageAsset; onGenerateVariants: (seed: GenerateSeed) => void }) {
  const project = useProjectStore((s) => s.project)
  const editScene = useProjectStore((s) => s.editScene)
  const mutate = useProjectStore((s) => s.mutate)
  const flush = useProjectStore((s) => s.flush)
  const [decision, setDecision] = useState<UpscaleDecision | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  if (!project) return null

  const linked = asset.upscaledAssetId ? project.assets.find((a) => a.id === asset.upscaledAssetId) : undefined
  const original = asset.upscaledOf ? project.assets.find((a) => a.id === asset.upscaledOf) : undefined
  const isBackground = project.backgroundAssetId === asset.id

  const guard = async (key: string, fn: () => Promise<void>) => {
    setBusy(key)
    try {
      await fn()
    } catch (e) {
      toast.error(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  const pickUpscaled = () =>
    guard('pick', async () => {
      await flush()
      const r = await call('assets:pickUpscaled', { projectId: project.id, originalAssetId: asset.id })
      if (r.status === 'imported') {
        await mutate(async () => r.project)
        toast.success('Versión 4K importada y vinculada (3840×2160 verificado)')
      } else if (r.status === 'needsDecision') {
        setDecision({ filePath: r.filePath, width: r.width, height: r.height })
      }
    })

  const conform = (mode: 'crop' | 'fit') => {
    const d = decision
    setDecision(null)
    if (!d) return
    void guard('conform', async () => {
      await mutate((projectId) =>
        call('assets:importUpscaled', { projectId, originalAssetId: asset.id, filePath: d.filePath, mode }),
      )
      toast.success(`Versión 4K creada (${mode === 'crop' ? 'recorte' : 'ajuste'}) y validada a 3840×2160`)
    })
  }

  const gen = asset.generation
  const params = gen?.params ? scenePromptParamsSchema.safeParse(gen.params) : null

  return (
    <>
      <InspectorSection title="Imagen seleccionada">
        <InspectorRow label="Archivo">
          <span className="truncate text-[11px]" title={asset.relativePath}>
            {asset.name}
          </span>
        </InspectorRow>
        <InspectorRow label="Resolución">
          <span className="font-mono text-[11px]" data-testid="inspector-resolution">
            {asset.width}×{asset.height}
          </span>
        </InspectorRow>
        <InspectorRow label="Formato">
          <span className="text-[11px] uppercase">
            {asset.format} · {formatBytes(asset.sizeBytes)}
          </span>
        </InspectorRow>
        <InspectorRow label="Origen">
          <span className="text-[11px]">
            {SOURCE_LABEL[asset.source]} · {formatDate(asset.importedAt)}
          </span>
        </InspectorRow>
        <div className="flex flex-wrap gap-1">
          <Button size="sm" disabled={isBackground} onClick={() => editScene(() => ({ backgroundAssetId: asset.id }))}>
            <Wallpaper /> {isBackground ? 'Es el fondo' : 'Usar como fondo'}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void call('assets:reveal', { projectId: project.id, relativePath: asset.relativePath })}>
            <FolderSearch /> Abrir carpeta
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void guard('export', async () => {
                const dest = await call('assets:exportCopy', { projectId: project.id, assetId: asset.id })
                if (dest) toast.success(`Copia exportada a ${dest}`)
              })
            }
          >
            <Download /> Exportar copia
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void guard('clip', async () => {
                await call('assets:copyToClipboard', { projectId: project.id, assetId: asset.id })
                toast.success('Imagen copiada al portapapeles')
              })
            }
          >
            <ClipboardCopy /> Copiar
          </Button>
        </div>
      </InspectorSection>

      {asset.source === 'upscaled' ? (
        <InspectorSection title="Escalado a 4K">
          <p className="text-[11px] text-muted">
            Versión 4K de <span className="text-fg">{original?.name ?? 'una imagen eliminada'}</span>.
          </p>
          <Badge tone="success" className="self-start">
            Validada {asset.width}×{asset.height}
          </Badge>
        </InspectorSection>
      ) : (
        <InspectorSection title="Escalado a 4K">
          <InspectorRow label="Estado">
            <span>{upscaleBadge(asset)}</span>
          </InspectorRow>
          {linked ? (
            <>
              <InspectorRow label="Versión 4K">
                <span className="truncate text-[11px]" title={linked.name}>
                  {linked.name}
                </span>
              </InspectorRow>
              <Button
                size="sm"
                disabled={project.backgroundAssetId === linked.id}
                onClick={() => editScene(() => ({ backgroundAssetId: linked.id }))}
                className="self-start"
              >
                <Wallpaper /> {project.backgroundAssetId === linked.id ? 'La versión 4K es el fondo' : 'Usar versión 4K como fondo'}
              </Button>
            </>
          ) : (
            <p className="text-[11px] text-muted">
              1. Exporta o copia la imagen. 2. Escálala con tu herramienta a 3840×2160. 3. Impórtala aquí: quedará vinculada y el
              original no se sustituye.
            </p>
          )}
          <Button size="sm" variant={linked ? 'secondary' : 'primary'} className="self-start" disabled={busy !== null} onClick={() => void pickUpscaled()}>
            {busy === 'pick' || busy === 'conform' ? <Spinner className="size-3" /> : <ImageUp />}
            {linked ? 'Reemplazar versión 4K…' : 'Importar versión 4K…'}
          </Button>
        </InspectorSection>
      )}

      {gen ? (
        <InspectorSection title="Generación">
          <InspectorRow label="Proveedor">
            <span className="text-[11px]">{gen.provider}</span>
          </InspectorRow>
          <InspectorRow label="Fecha">
            <span className="text-[11px]">{formatDate(gen.generatedAt)}</span>
          </InspectorRow>
          {gen.runId ? (
            <InspectorRow label="Sesión">
              <span className="truncate font-mono text-[10px] text-subtle select-text" title={gen.runId}>
                {gen.runId}
              </span>
            </InspectorRow>
          ) : null}
          <p className="max-h-32 overflow-y-auto rounded bg-bg p-1.5 font-mono text-[10px] leading-snug text-muted select-text">
            {gen.prompt}
          </p>
          <Button
            size="sm"
            className="self-start"
            onClick={() => onGenerateVariants({ prompt: gen.prompt, ...(params?.success ? { params: params.data } : {}) })}
          >
            <Sparkles /> Generar variantes
          </Button>
        </InspectorSection>
      ) : null}

      <div className="p-3">
        <Button size="sm" variant="ghost" className="text-danger" onClick={() => setConfirmDelete(true)}>
          <Trash2 /> Eliminar del proyecto
        </Button>
      </div>

      <UpscaleDecisionDialog decision={decision} onChoose={conform} onCancel={() => setDecision(null)} />
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="¿Eliminar imagen del proyecto?"
        description={`«${asset.name}» se quitará del proyecto y su archivo irá a la papelera.${
          isBackground ? ' Es el fondo actual: el proyecto quedará sin fondo.' : ''
        }`}
        confirmLabel="Eliminar"
        destructive
        onConfirm={() =>
          void guard('delete', async () => {
            await mutate((projectId) => call('assets:delete', { projectId, assetId: asset.id }))
            toast.success('Imagen eliminada')
          })
        }
      />
    </>
  )
}
