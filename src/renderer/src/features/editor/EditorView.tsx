import { AlertCircle, ArrowLeft, Check, Clapperboard, Film, ImagePlus, Loader2, Settings, Sparkles } from 'lucide-react'
import { Tabs } from 'radix-ui'
import { Group, Panel, Separator } from 'react-resizable-panels'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/misc'
import { Tooltip } from '@/components/ui/tooltip'
import { useHotkeys } from '@/lib/hotkeys'
import { useAppStore } from '@/stores/appStore'
import { useProjectStore } from '@/stores/projectStore'
import type { SaveState } from '@/stores/projectStore'
import { AssetPanel } from './AssetPanel'
import { GenerateDialog } from '@/features/generate/GenerateDialog'
import type { GenerateSeed } from '@/features/generate/GenerateDialog'
import { JobsButton } from '@/features/generate/JobsButton'
import { ExportDialog } from '@/features/export/ExportDialog'
import { LibraryPanel } from '@/features/library/LibraryPanel'
import { onJobUpdate } from '@/stores/jobsStore'
import { duplicateLayer } from '@shared/engine/layers'
import { useEditorStore } from '@/stores/editorStore'
import { useTransportStore } from '@/stores/transportStore'
import { InspectorPanel } from './InspectorPanel'
import { LayersPanel } from './LayersPanel'
import { PreviewPanel } from './PreviewPanel'
import { MixerPanel } from '@/features/audio/MixerPanel'
import { useImportImages } from './useImportImages'

function SaveIndicator({ state, error }: { state: SaveState; error: string | null }) {
  if (state === 'error') {
    return (
      <Tooltip content={error ?? 'Error al guardar'}>
        <span className="flex items-center gap-1 text-[11px] text-danger">
          <AlertCircle className="size-3.5" /> Error al guardar
        </span>
      </Tooltip>
    )
  }
  if (state === 'saved') {
    return (
      <span className="flex items-center gap-1 text-[11px] text-subtle" data-testid="save-state">
        <Check className="size-3.5" /> Guardado
      </span>
    )
  }
  return (
    <span className="flex items-center gap-1 text-[11px] text-muted" data-testid="save-state">
      <Loader2 className="size-3.5 animate-spin" /> {state === 'saving' ? 'Guardando…' : 'Cambios pendientes'}
    </span>
  )
}

const handle = 'w-px bg-border transition-colors hover:bg-accent data-[separator=active]:bg-accent'
const handleH = 'h-px bg-border transition-colors hover:bg-accent data-[separator=active]:bg-accent'

export function EditorView() {
  const project = useProjectStore((s) => s.project)
  const loading = useProjectStore((s) => s.loading)
  const saveState = useProjectStore((s) => s.saveState)
  const saveError = useProjectStore((s) => s.saveError)
  const flush = useProjectStore((s) => s.flush)
  const closeProject = useProjectStore((s) => s.close)
  const setView = useAppStore((s) => s.setView)
  const openSettings = useAppStore((s) => s.openSettings)
  const importImages = useImportImages()
  const reload = useProjectStore((s) => s.reload)
  const selection = useEditorStore((s) => s.selection)
  const setSelection = useEditorStore((s) => s.select)
  const undo = useProjectStore((s) => s.undo)
  const redo = useProjectStore((s) => s.redo)
  const editScene = useProjectStore((s) => s.editScene)
  const [leftTab, setLeftTab] = useState('layers')

  // Fresh editor state per project.
  useEffect(() => {
    useEditorStore.setState({ selection: null, editingMaskId: null })
    useTransportStore.setState({ time: 0, playing: false })
  }, [project?.id])
  const [generate, setGenerate] = useState<{ open: boolean; seed?: GenerateSeed }>({ open: false })
  const [exportOpen, setExportOpen] = useState(false)

  // When a generation for this project finishes, pick up the new images and select the first one.
  useEffect(
    () =>
      onJobUpdate((job, previous) => {
        const current = useProjectStore.getState().project
        if (!current || job.projectId !== current.id || previous?.status === job.status) return
        if (job.kind === 'render') return
        if (job.status === 'succeeded' && job.assignTo) {
          // A lit version for «Luz de chimenea»: plug it into its layer (undoable, like any edit).
          const { layerId, param } = job.assignTo
          const assetId = job.resultAssetIds[0]
          void reload().then(() => {
            if (!assetId || !useProjectStore.getState().project?.layers.some((l) => l.id === layerId)) return
            editScene((s) => ({ layers: s.layers.map((l) => (l.id === layerId ? { ...l, params: { ...l.params, [param]: assetId } } : l)) }))
            setSelection({ type: 'layer', id: layerId })
            toast.success('Versión encendida lista: la luz de chimenea ya está aplicada')
          })
        } else if (job.status === 'succeeded') {
          void reload().then(() => {
            const first = job.resultAssetIds[0]
            if (first) setSelection({ type: 'asset', id: first })
            setLeftTab('project')
            toast.success(`${job.resultAssetIds.length} imagen(es) generadas`)
          })
        } else if (job.status === 'failed') {
          toast.error(`Generación fallida: ${job.error ?? 'error desconocido'}`)
        }
      }),
    [reload, setSelection, editScene],
  )

  const goDashboard = async () => {
    await closeProject()
    setView({ name: 'dashboard' })
  }

  useHotkeys({
    'mod+s': () => void flush().then(() => toast.success('Proyecto guardado')),
    'mod+i': () => void importImages(),
    'mod+w': () => void goDashboard(),
    'mod+g': () => setGenerate({ open: true }),
    'mod+z': undo,
    'mod+shift+z': redo,
    'mod+d': () => {
      const sel = useEditorStore.getState().selection
      if (sel?.type !== 'layer') return
      editScene((s) => {
        const i = s.layers.findIndex((l) => l.id === sel.id)
        const src = s.layers[i]
        if (!src) return {}
        const copy = duplicateLayer(src, s.layers)
        const layers = [...s.layers]
        layers.splice(i + 1, 0, copy)
        setSelection({ type: 'layer', id: copy.id })
        return { layers }
      })
    },
    backspace: () => deleteSelectedLayer(),
    delete: () => deleteSelectedLayer(),
    escape: () => {
      if (useEditorStore.getState().editingMaskId) useEditorStore.getState().editMask(null)
    },
  })

  function deleteSelectedLayer() {
    const sel = useEditorStore.getState().selection
    if (sel?.type !== 'layer') return
    const layer = useProjectStore.getState().project?.layers.find((l) => l.id === sel.id)
    if (!layer || layer.locked) return
    editScene((s) => ({ layers: s.layers.filter((l) => l.id !== sel.id) }))
    setSelection(null)
  }

  if (loading || !project) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner />
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border bg-panel px-2">
        <Tooltip content="Volver a proyectos" shortcut="⌘W">
          <Button variant="ghost" size="icon" onClick={() => void goDashboard()} aria-label="Volver a proyectos">
            <ArrowLeft />
          </Button>
        </Tooltip>
        <Clapperboard className="size-4 text-accent" />
        <span className="max-w-[320px] truncate text-[13px] font-semibold" data-testid="editor-project-name">
          {project.name}
        </span>
        <span className="mx-1 h-4 w-px bg-border" />
        <SaveIndicator state={saveState} error={saveError} />
        <div className="flex-1" />
        <JobsButton />
        <Tooltip content="Renderizar el vídeo final">
          <Button variant="ghost" size="sm" onClick={() => setExportOpen(true)} data-testid="export-open">
            <Film /> Exportar
          </Button>
        </Tooltip>
        <Tooltip content="Generar escenario con IA" shortcut="⌘G">
          <Button variant="ghost" size="sm" onClick={() => setGenerate({ open: true })}>
            <Sparkles /> Generar
          </Button>
        </Tooltip>
        <Tooltip content="Importar imágenes" shortcut="⌘I">
          <Button variant="ghost" size="sm" onClick={() => void importImages()}>
            <ImagePlus /> Importar
          </Button>
        </Tooltip>
        <Tooltip content="Ajustes" shortcut="⌘,">
          <Button variant="ghost" size="icon" onClick={openSettings} aria-label="Ajustes">
            <Settings />
          </Button>
        </Tooltip>
      </header>

      <Group orientation="vertical" className="min-h-0 flex-1">
        <Panel defaultSize="72%" minSize="30%">
          <Group orientation="horizontal">
            <Panel defaultSize={260} minSize={180} maxSize="35%">
              <Tabs.Root value={leftTab} onValueChange={setLeftTab} className="flex h-full flex-col bg-panel">
                <Tabs.List className="flex h-8 shrink-0 border-b border-border bg-panel-2">
                  {[
                    ['layers', 'Capas'],
                    ['project', 'Recursos'],
                    ['library', 'Biblioteca'],
                  ].map(([value, label]) => (
                    <Tabs.Trigger
                      key={value}
                      value={value!}
                      className="flex-1 border-b-2 border-transparent text-[11px] font-semibold uppercase tracking-wider text-subtle hover:text-muted data-[state=active]:border-accent data-[state=active]:text-fg"
                    >
                      {label}
                    </Tabs.Trigger>
                  ))}
                </Tabs.List>
                <Tabs.Content value="layers" className="min-h-0 flex-1">
                  <LayersPanel />
                </Tabs.Content>
                <Tabs.Content value="project" className="min-h-0 flex-1">
                  <AssetPanel
                    selectedAssetId={selection?.type === 'asset' ? selection.id : null}
                    onSelect={(id) => setSelection({ type: 'asset', id })}
                  />
                </Tabs.Content>
                <Tabs.Content value="library" className="min-h-0 flex-1">
                  <LibraryPanel
                    selectedId={selection?.type === 'library' ? selection.id : null}
                    onSelect={(id) => setSelection({ type: 'library', id })}
                  />
                </Tabs.Content>
              </Tabs.Root>
            </Panel>
            <Separator className={handle} />
            <Panel minSize="30%">
              <PreviewPanel />
            </Panel>
            <Separator className={handle} />
            <Panel defaultSize={300} minSize={220} maxSize="40%">
              <InspectorPanel onGenerateVariants={(seed) => setGenerate({ open: true, seed })} />
            </Panel>
          </Group>
        </Panel>
        <Separator className={handleH} />
        <Panel defaultSize="28%" minSize={120}>
          <MixerPanel />
        </Panel>
      </Group>
      {exportOpen ? <ExportDialog project={project} open onOpenChange={setExportOpen} /> : null}
      <GenerateDialog
        open={generate.open}
        seed={generate.seed}
        projectId={project.id}
        onOpenChange={(open) => setGenerate((g) => ({ ...g, open }))}
      />
    </div>
  )
}
