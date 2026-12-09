import { AlertCircle, ArrowLeft, Check, Clapperboard, ImagePlus, Loader2, Settings } from 'lucide-react'
import { Group, Panel, Separator } from 'react-resizable-panels'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/misc'
import { Tooltip } from '@/components/ui/tooltip'
import { useHotkeys } from '@/lib/hotkeys'
import { useAppStore } from '@/stores/appStore'
import { useProjectStore } from '@/stores/projectStore'
import type { SaveState } from '@/stores/projectStore'
import { AssetPanel } from './AssetPanel'
import { InspectorPanel } from './InspectorPanel'
import { PreviewPanel } from './PreviewPanel'
import { TimelinePanel } from './TimelinePanel'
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
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null)

  const goDashboard = async () => {
    await closeProject()
    setView({ name: 'dashboard' })
  }

  useHotkeys({
    'mod+s': () => void flush().then(() => toast.success('Proyecto guardado')),
    'mod+i': () => void importImages(),
    'mod+w': () => void goDashboard(),
  })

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
              <AssetPanel selectedAssetId={selectedAssetId} onSelect={setSelectedAssetId} />
            </Panel>
            <Separator className={handle} />
            <Panel minSize="30%">
              <PreviewPanel />
            </Panel>
            <Separator className={handle} />
            <Panel defaultSize={300} minSize={220} maxSize="40%">
              <InspectorPanel selectedAssetId={selectedAssetId} />
            </Panel>
          </Group>
        </Panel>
        <Separator className={handleH} />
        <Panel defaultSize="28%" minSize={120}>
          <TimelinePanel />
        </Panel>
      </Group>
    </div>
  )
}
