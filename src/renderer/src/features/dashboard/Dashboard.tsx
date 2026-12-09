import { Clapperboard, Copy, FolderOpen, Monitor, MoreHorizontal, Pencil, Plus, RefreshCw, Settings, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { ProjectSummary } from '@shared/schemas/project'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/dialog'
import { ContextMenu, DropdownMenu } from '@/components/ui/menu'
import type { MenuItems } from '@/components/ui/menu'
import { Badge, EmptyState, Spinner } from '@/components/ui/misc'
import { Tooltip } from '@/components/ui/tooltip'
import { call, errorMessage } from '@/lib/api'
import { useHotkeys } from '@/lib/hotkeys'
import { formatDate, formatDuration, resolutionLabel } from '@/lib/utils'
import { useAppStore } from '@/stores/appStore'
import { useProjectStore } from '@/stores/projectStore'
import { CreateProjectDialog, RenameProjectDialog } from './ProjectDialogs'

const EXPORT_BADGE: Record<ProjectSummary['exportStatus'], { label: string; tone: 'neutral' | 'accent' | 'success' | 'danger' }> = {
  never: { label: 'Sin exportar', tone: 'neutral' },
  rendering: { label: 'Renderizando', tone: 'accent' },
  done: { label: 'Exportado', tone: 'success' },
  failed: { label: 'Error de exportación', tone: 'danger' },
}

export function Dashboard() {
  const setView = useAppStore((s) => s.setView)
  const openSettings = useAppStore((s) => s.openSettings)
  const openProject = useProjectStore((s) => s.open)
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [renaming, setRenaming] = useState<ProjectSummary | null>(null)
  const [deleting, setDeleting] = useState<ProjectSummary | null>(null)

  const refresh = useCallback(async () => {
    setError(null)
    try {
      setProjects(await call('projects:list'))
    } catch (e) {
      setError(errorMessage(e))
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useHotkeys({ 'mod+n': () => setCreateOpen(true) })

  const open = async (id: string) => {
    await openProject(id)
    const { loadError } = useProjectStore.getState()
    if (loadError) toast.error(`No se pudo abrir el proyecto: ${loadError}`)
    else setView({ name: 'editor', projectId: id })
  }

  const run = async (action: () => Promise<unknown>, success: string) => {
    try {
      await action()
      toast.success(success)
      await refresh()
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }

  const menuFor = (p: ProjectSummary): MenuItems => [
    { label: 'Abrir', icon: <FolderOpen />, onSelect: () => void open(p.id) },
    { label: 'Renombrar', icon: <Pencil />, onSelect: () => setRenaming(p) },
    { label: 'Duplicar', icon: <Copy />, onSelect: () => void run(() => call('projects:duplicate', { id: p.id }), 'Proyecto duplicado') },
    { label: 'Mostrar en Finder', icon: <Monitor />, onSelect: () => void call('projects:revealFolder', { id: p.id }) },
    'separator',
    { label: 'Eliminar…', icon: <Trash2 />, danger: true, onSelect: () => setDeleting(p) },
  ]

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-11 shrink-0 items-center justify-between border-b border-border bg-panel px-4">
        <div className="flex items-center gap-2">
          <Clapperboard className="size-4 text-accent" />
          <span className="text-[13px] font-semibold">Ambience Studio</span>
          <span className="text-subtle">/</span>
          <span className="text-muted">Proyectos</span>
        </div>
        <div className="flex items-center gap-1">
          <Tooltip content="Recargar lista">
            <Button variant="ghost" size="icon" onClick={() => void refresh()} aria-label="Recargar">
              <RefreshCw />
            </Button>
          </Tooltip>
          <Tooltip content="Ajustes" shortcut="⌘,">
            <Button variant="ghost" size="icon" onClick={openSettings} aria-label="Ajustes">
              <Settings />
            </Button>
          </Tooltip>
          <Tooltip content="Nuevo proyecto" shortcut="⌘N">
            <Button variant="primary" onClick={() => setCreateOpen(true)}>
              <Plus /> Nuevo proyecto
            </Button>
          </Tooltip>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto p-5">
        {error ? (
          <EmptyState icon={<RefreshCw />} title="No se pudieron cargar los proyectos">
            <p className="mb-3">{error}</p>
            <Button onClick={() => void refresh()}>Reintentar</Button>
          </EmptyState>
        ) : projects === null ? (
          <div className="flex h-full items-center justify-center">
            <Spinner />
          </div>
        ) : projects.length === 0 ? (
          <EmptyState icon={<Clapperboard />} title="Aún no hay proyectos">
            <p className="mb-3">Crea un proyecto para empezar a componer un escenario ambiental.</p>
            <Button variant="primary" onClick={() => setCreateOpen(true)}>
              <Plus /> Crear proyecto
            </Button>
          </EmptyState>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-4" data-testid="project-grid">
            {projects.map((p) => (
              <ContextMenu key={p.id} items={menuFor(p)}>
                <div
                  role="button"
                  tabIndex={0}
                  data-testid="project-card"
                  onDoubleClick={() => void open(p.id)}
                  onKeyDown={(e) => e.key === 'Enter' && void open(p.id)}
                  className="group overflow-hidden rounded-lg border border-border bg-panel transition-colors hover:border-border-strong focus-visible:border-accent"
                >
                  <div className="relative aspect-video bg-bg">
                    {p.thumbnailUrl ? (
                      <img src={p.thumbnailUrl} alt="" className="size-full object-cover" draggable={false} />
                    ) : (
                      <div className="checkerboard flex size-full items-center justify-center text-subtle">
                        <Clapperboard className="size-6" />
                      </div>
                    )}
                    <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[10px] text-fg">
                      {formatDuration(p.durationSec)}
                    </span>
                  </div>
                  <div className="flex items-start gap-2 p-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium" title={p.name}>
                        {p.name}
                      </p>
                      <p className="mt-0.5 text-[11px] text-subtle">{formatDate(p.updatedAt)}</p>
                      <div className="mt-2 flex flex-wrap gap-1">
                        <Badge>
                          {resolutionLabel(p.resolution.width, p.resolution.height)} · {p.fps} fps
                        </Badge>
                        <Badge tone={EXPORT_BADGE[p.exportStatus].tone}>{EXPORT_BADGE[p.exportStatus].label}</Badge>
                      </div>
                    </div>
                    <DropdownMenu items={menuFor(p)}>
                      <Button variant="ghost" size="icon-sm" aria-label="Acciones del proyecto">
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenu>
                  </div>
                  <div className="flex border-t border-border opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                    <Button variant="ghost" size="sm" className="h-7 flex-1 rounded-none" onClick={() => void open(p.id)}>
                      Abrir
                    </Button>
                  </div>
                </div>
              </ContextMenu>
            ))}
          </div>
        )}
      </main>

      <CreateProjectDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreate={async (name, durationSec) => {
          const project = await call('projects:create', { name, durationSec })
          await open(project.id)
        }}
      />
      <RenameProjectDialog
        project={renaming}
        onOpenChange={(o) => !o && setRenaming(null)}
        onRename={(name) =>
          renaming ? run(() => call('projects:rename', { id: renaming.id, name }), 'Proyecto renombrado') : Promise.resolve()
        }
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="¿Eliminar proyecto?"
        description={`«${deleting?.name ?? ''}» y todos sus recursos se moverán a la papelera del sistema.`}
        confirmLabel="Eliminar"
        destructive
        onConfirm={() => deleting && void run(() => call('projects:delete', { id: deleting.id }), 'Proyecto enviado a la papelera')}
      />
    </div>
  )
}
