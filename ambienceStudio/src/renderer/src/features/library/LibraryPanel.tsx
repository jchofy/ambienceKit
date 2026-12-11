import { FileJson, Film, FolderPlus, FolderSearch, ImagePlus, Music, Pause, Play, Plus, Search, Star, Trash2, Upload } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { toast } from 'sonner'
import { libraryMediaUrl } from '@shared/ipc'
import { LIBRARY_KIND_EXTENSIONS, LIBRARY_KIND_LABELS, libraryKindSchema } from '@shared/schemas/library'
import type { LibraryItem, LibraryKind } from '@shared/schemas/library'
import { Button } from '@/components/ui/button'
import { ConfirmDialog, Dialog, DialogContent } from '@/components/ui/dialog'
import { Input, NativeSelect } from '@/components/ui/input'
import { ContextMenu } from '@/components/ui/menu'
import { Badge, EmptyState, Spinner } from '@/components/ui/misc'
import { Tooltip } from '@/components/ui/tooltip'
import { call, errorMessage } from '@/lib/api'
import { cn, formatDuration } from '@/lib/utils'
import { useFileDrop } from '@/features/editor/AssetPanel'
import { useLibraryStore } from '@/stores/libraryStore'
import { useProjectStore } from '@/stores/projectStore'

const KINDS = libraryKindSchema.options
const ALL = '__all__'
const NONE = '__none__'

/** Guesses the library kind for a dropped file from its extension. */
export function inferKind(file: string): LibraryKind | null {
  const ext = file.split('.').pop()?.toLowerCase() ?? ''
  if (LIBRARY_KIND_EXTENSIONS.image.includes(ext)) return 'image'
  if (LIBRARY_KIND_EXTENSIONS.video.includes(ext)) return 'video'
  if (LIBRARY_KIND_EXTENSIONS.sound.includes(ext)) return 'sound'
  if (ext === 'json') return 'preset'
  return null
}

// One shared preview player so only one sound plays at a time.
const player = typeof Audio !== 'undefined' ? new Audio() : null

export function useAudioPreview() {
  const [playingId, setPlayingId] = useState<string | null>(null)
  useEffect(() => {
    if (!player) return
    const stop = () => setPlayingId(null)
    player.addEventListener('ended', stop)
    player.addEventListener('pause', stop)
    return () => {
      player.removeEventListener('ended', stop)
      player.removeEventListener('pause', stop)
      player.pause()
    }
  }, [])
  const toggle = (item: LibraryItem) => {
    if (!player) return
    if (playingId === item.id) {
      player.pause()
      return
    }
    player.src = libraryMediaUrl(item.relativePath)
    player
      .play()
      .then(() => setPlayingId(item.id))
      .catch((e) => toast.error(`No se puede reproducir: ${errorMessage(e)}`))
  }
  return { playingId, toggle }
}

function ItemThumb({ item, playing, onToggle }: { item: LibraryItem; playing: boolean; onToggle: () => void }) {
  const box = 'flex aspect-video w-16 shrink-0 items-center justify-center rounded-sm bg-bg text-subtle'
  if (['image', 'texture', 'mask'].includes(item.kind)) {
    return <img src={libraryMediaUrl(item.relativePath)} alt="" loading="lazy" draggable={false} className={cn(box, 'object-cover')} />
  }
  if (item.kind === 'video') {
    return (
      <div className={cn(box, 'relative overflow-hidden')}>
        <video src={`${libraryMediaUrl(item.relativePath)}#t=0.5`} preload="metadata" muted className="size-full object-cover" />
        <Film className="absolute size-3.5 text-white/80" />
      </div>
    )
  }
  if (item.kind === 'sound' || item.kind === 'music') {
    return (
      <button
        className={cn(box, 'hover:bg-hover hover:text-fg', playing && 'text-accent')}
        aria-label={playing ? 'Pausar' : 'Reproducir'}
        onClick={(e) => {
          e.stopPropagation()
          onToggle()
        }}
      >
        {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
      </button>
    )
  }
  return (
    <div className={box}>
      <FileJson className="size-4" />
    </div>
  )
}

function itemMeta(item: LibraryItem): string {
  const m = item.media
  const parts: string[] = []
  if (m.width && m.height) parts.push(`${m.width}×${m.height}`)
  if (m.durationSec !== undefined) parts.push(formatDuration(m.durationSec))
  if (m.sampleRate) parts.push(`${(m.sampleRate / 1000).toFixed(1)} kHz`)
  if (m.channels) parts.push(m.channels === 1 ? 'mono' : m.channels === 2 ? 'estéreo' : `${m.channels} canales`)
  return parts.join(' · ')
}

export function LibraryPanel({ selectedId, onSelect }: { selectedId: string | null; onSelect: (id: string) => void }) {
  const { index, error, load, importFiles, update, remove, addCategory } = useLibraryStore()
  const project = useProjectStore((s) => s.project)
  const mutateProject = useProjectStore((s) => s.mutate)
  const [kind, setKind] = useState<LibraryKind | typeof ALL>(ALL)
  const [category, setCategory] = useState<string>(ALL)
  const [query, setQuery] = useState('')
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [deleting, setDeleting] = useState<LibraryItem | null>(null)
  const [newCategoryOpen, setNewCategoryOpen] = useState(false)
  const [newCategory, setNewCategory] = useState('')
  const audio = useAudioPreview()

  // Re-read on every visit: files can be added to the library outside this window.
  useEffect(() => {
    void load()
  }, [load])

  const reportImport = (res: Awaited<ReturnType<typeof importFiles>>) => {
    if (res.imported.length) toast.success(`${res.imported.length} recurso(s) añadidos a la biblioteca`)
    for (const f of res.failed) toast.error(`${f.file}: ${f.error}`)
  }

  const runImport = async (k: LibraryKind, paths?: string[]) => {
    try {
      reportImport(await importFiles(k, category !== ALL && category !== NONE ? category : undefined, paths))
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }

  const drop = useFileDrop((paths) => {
    const groups = new Map<LibraryKind, string[]>()
    for (const p of paths) {
      const k = kind !== ALL ? kind : inferKind(p)
      if (!k) {
        toast.error(`Tipo de archivo no reconocido: ${p.split('/').pop()}`)
        continue
      }
      groups.set(k, [...(groups.get(k) ?? []), p])
    }
    for (const [k, list] of groups) void runImport(k, list)
  })

  const categories = kind !== ALL ? (index?.categories[kind] ?? []) : []
  const items = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (index?.items ?? [])
      .filter((i) => kind === ALL || i.kind === kind)
      .filter((i) => category === ALL || (category === NONE ? !i.category : i.category === category))
      .filter((i) => !favoritesOnly || i.favorite)
      .filter(
        (i) =>
          !q ||
          i.name.toLowerCase().includes(q) ||
          i.category.toLowerCase().includes(q) ||
          i.tags.some((t) => t.toLowerCase().includes(q)) ||
          i.license.author.toLowerCase().includes(q),
      )
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.importedAt.localeCompare(a.importedAt))
  }, [index, kind, category, favoritesOnly, query])

  const addToProject = async (item: LibraryItem) => {
    try {
      await mutateProject(async (projectId) => (await call('library:addToProject', { projectId, itemId: item.id })).project)
      toast.success(`«${item.name}» añadido al proyecto`)
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }

  const submitCategory = async (e: FormEvent) => {
    e.preventDefault()
    if (kind === ALL || !newCategory.trim()) return
    try {
      await addCategory(kind, newCategory.trim())
      setCategory(newCategory.trim())
      setNewCategoryOpen(false)
      setNewCategory('')
    } catch (err) {
      toast.error(errorMessage(err))
    }
  }

  return (
    <div className={cn('flex h-full flex-col', drop.over && 'ring-1 ring-inset ring-accent')} {...drop.props}>
      <div className="flex flex-col gap-1.5 border-b border-border p-1.5">
        <div className="flex gap-1">
          <NativeSelect
            aria-label="Tipo de recurso"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as LibraryKind | typeof ALL)
              setCategory(ALL)
            }}
          >
            <option value={ALL}>Todos los tipos</option>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {LIBRARY_KIND_LABELS[k]}
              </option>
            ))}
          </NativeSelect>
          <Tooltip content={kind === ALL ? 'Elige un tipo para importar' : `Importar ${LIBRARY_KIND_LABELS[kind].toLowerCase()}`}>
            <span>
              <Button size="icon" disabled={kind === ALL} aria-label="Importar a la biblioteca" onClick={() => kind !== ALL && void runImport(kind)}>
                <Upload />
              </Button>
            </span>
          </Tooltip>
        </div>
        {kind !== ALL ? (
          <div className="flex gap-1">
            <NativeSelect aria-label="Categoría" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value={ALL}>Todas las categorías</option>
              <option value={NONE}>Sin categoría</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </NativeSelect>
            <Tooltip content="Nueva categoría">
              <Button size="icon" aria-label="Nueva categoría" onClick={() => setNewCategoryOpen(true)}>
                <FolderPlus />
              </Button>
            </Tooltip>
          </div>
        ) : null}
        <div className="flex gap-1">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-subtle" />
            <Input className="pl-6" placeholder="Buscar nombre, etiqueta, autor…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <Tooltip content="Solo favoritos">
            <Button
              size="icon"
              variant={favoritesOnly ? 'primary' : 'secondary'}
              aria-label="Solo favoritos"
              aria-pressed={favoritesOnly}
              onClick={() => setFavoritesOnly((v) => !v)}
            >
              <Star />
            </Button>
          </Tooltip>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {error ? (
          <EmptyState icon={<Music />} title="Error en la biblioteca">
            {error}
          </EmptyState>
        ) : !index ? (
          <div className="flex justify-center p-4">
            <Spinner />
          </div>
        ) : items.length === 0 ? (
          <EmptyState icon={<Plus />} title={index.items.length ? 'Sin resultados' : 'Biblioteca vacía'}>
            Arrastra aquí imágenes, vídeos, sonidos o música, o elige un tipo y pulsa importar.
          </EmptyState>
        ) : (
          <ul className="flex flex-col gap-1" data-testid="library-list">
            {items.map((item) => (
              <ContextMenu
                key={item.id}
                items={[
                  ...(['image', 'texture', 'video', 'sound', 'music'].includes(item.kind) && project
                    ? [{ label: 'Añadir al proyecto', icon: <ImagePlus />, onSelect: () => void addToProject(item) }]
                    : []),
                  {
                    label: item.favorite ? 'Quitar de favoritos' : 'Marcar como favorito',
                    icon: <Star />,
                    onSelect: () => void update(item.id, { favorite: !item.favorite }).catch((e) => toast.error(errorMessage(e))),
                  },
                  { label: 'Mostrar en Finder', icon: <FolderSearch />, onSelect: () => void call('library:reveal', { id: item.id }) },
                  'separator',
                  { label: 'Eliminar…', icon: <Trash2 />, danger: true, onSelect: () => setDeleting(item) },
                ]}
              >
                <li
                  tabIndex={0}
                  onClick={() => onSelect(item.id)}
                  className={cn(
                    'flex cursor-default gap-2 rounded-md border border-transparent p-1.5 hover:bg-hover',
                    selectedId === item.id && 'border-accent/50 bg-accent-soft',
                  )}
                >
                  <ItemThumb item={item} playing={audio.playingId === item.id} onToggle={() => audio.toggle(item)} />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1 truncate text-[11px] font-medium" title={item.name}>
                      {item.favorite ? <Star className="size-3 shrink-0 fill-warning text-warning" /> : null}
                      <span className="truncate">{item.name}</span>
                    </p>
                    <p className="truncate font-mono text-[10px] text-subtle">{itemMeta(item)}</p>
                    <div className="mt-0.5 flex flex-wrap gap-1">
                      {kind === ALL ? <Badge>{LIBRARY_KIND_LABELS[item.kind]}</Badge> : null}
                      {item.category ? <Badge>{item.category}</Badge> : null}
                      {item.synthetic ? <Badge tone="accent">Sintético</Badge> : null}
                      {item.license.commercialUse === 'not-allowed' ? (
                        <Badge tone="danger">Sin uso comercial</Badge>
                      ) : item.license.commercialUse === 'unknown' ? (
                        <Badge tone="warning">Licencia ?</Badge>
                      ) : null}
                    </div>
                  </div>
                </li>
              </ContextMenu>
            ))}
          </ul>
        )}
      </div>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="¿Eliminar de la biblioteca?"
        description={`«${deleting?.name ?? ''}» se moverá a la papelera. Los proyectos que ya lo usan conservan su propia copia.`}
        confirmLabel="Eliminar"
        destructive
        onConfirm={() =>
          deleting &&
          void remove(deleting.id)
            .then(() => toast.success('Recurso eliminado'))
            .catch((e) => toast.error(errorMessage(e)))
        }
      />
      <Dialog open={newCategoryOpen} onOpenChange={setNewCategoryOpen}>
        <DialogContent title={`Nueva categoría de ${kind !== ALL ? LIBRARY_KIND_LABELS[kind].toLowerCase() : ''}`}>
          <form onSubmit={submitCategory} className="flex flex-col gap-3">
            <Input autoFocus aria-label="Nombre de la categoría" maxLength={100} value={newCategory} onChange={(e) => setNewCategory(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button onClick={() => setNewCategoryOpen(false)}>Cancelar</Button>
              <Button type="submit" variant="primary" disabled={!newCategory.trim()}>
                Crear
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
