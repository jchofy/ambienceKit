import {
  ArrowDown,
  ArrowUp,
  Copy,
  Eye,
  EyeOff,
  FileImage,
  Lock,
  Pencil,
  Plus,
  Scan,
  SquareDashed,
  Trash2,
  Unlock,
  Wallpaper,
} from 'lucide-react'
import { useState } from 'react'
import type { DragEvent, KeyboardEvent } from 'react'
import { toast } from 'sonner'
import { createLayer, createMask, duplicateLayer } from '@shared/engine/layers'
import { defaultParams, LAYER_PRESETS, LAYER_TYPE_ORDER, LAYER_TYPES } from '@shared/engine/registry'
import type { Layer, LayerType } from '@shared/schemas/layers'
import { Button } from '@/components/ui/button'
import { ContextMenu, DropdownMenu } from '@/components/ui/menu'
import type { MenuItems } from '@/components/ui/menu'
import { PanelHeader } from '@/components/ui/misc'
import { Tooltip } from '@/components/ui/tooltip'
import { call, errorMessage } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useEditorStore } from '@/stores/editorStore'
import { useProjectStore } from '@/stores/projectStore'
import { fireLightParams, FireLightDialog, startLitVersion } from './fireLight'
import { LAYER_ICONS } from './layerIcons'

function InlineName({ value, onCommit, onCancel }: { value: string; onCommit: (v: string) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState(value)
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Enter') onCommit(draft.trim() || value)
    if (e.key === 'Escape') onCancel()
    e.stopPropagation()
  }
  return (
    <input
      autoFocus
      className="h-5 w-full rounded border border-accent bg-bg px-1 text-[11px] outline-none"
      value={draft}
      maxLength={120}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => onCommit(draft.trim() || value)}
      onKeyDown={key}
      onClick={(e) => e.stopPropagation()}
    />
  )
}

/** Adds a layer of `type` above the current selection (or on top). Positioned media starts full-frame. */
export function useAddLayer() {
  const editScene = useProjectStore((s) => s.editScene)
  const select = useEditorStore((s) => s.select)
  return (type: LayerType, overrides: Partial<Layer> = {}): Layer | undefined => {
    const project = useProjectStore.getState().project
    if (!project) return undefined
    const layer = createLayer(type, project.layers, overrides)
    const sel = useEditorStore.getState().selection
    const idx = sel?.type === 'layer' ? project.layers.findIndex((l) => l.id === sel.id) : -1
    editScene((s) => {
      const layers = [...s.layers]
      layers.splice(idx >= 0 ? idx + 1 : layers.length, 0, layer)
      return { layers }
    })
    select({ type: 'layer', id: layer.id })
    return layer
  }
}

export function LayersPanel() {
  const project = useProjectStore((s) => s.project)
  const editScene = useProjectStore((s) => s.editScene)
  const { selection, select, editingMaskId, editMask } = useEditorStore()
  const addLayer = useAddLayer()
  const [renaming, setRenaming] = useState<string | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: string; above: boolean } | null>(null)
  const [fireLightOpen, setFireLightOpen] = useState(false)
  if (!project) return null

  // «Luz de chimenea» needs a fire-lit version of the background: reuse one, or ask before creating it.
  const addFireLight = (confirmed: boolean) => {
    const params = fireLightParams(project)
    if (!project.backgroundAssetId) {
      toast.error('Pon primero una imagen de fondo')
      return
    }
    if (!params.litAssetId && !confirmed) {
      setFireLightOpen(true)
      return
    }
    const layer = addLayer('fireLight', { params })
    if (layer && !params.litAssetId) void startLitVersion(project.id, layer.id)
  }

  const layersTopFirst = [...project.layers].reverse()
  const updateLayer = (id: string, fn: (l: Layer) => Layer, coalesce?: string) =>
    editScene((s) => ({ layers: s.layers.map((l) => (l.id === id ? fn(l) : l)) }), coalesce)
  const removeLayer = (id: string) => {
    editScene((s) => ({ layers: s.layers.filter((l) => l.id !== id) }))
    if (selection?.type === 'layer' && selection.id === id) select(null)
  }
  const move = (id: string, delta: number) =>
    editScene((s) => {
      const layers = [...s.layers]
      const i = layers.findIndex((l) => l.id === id)
      const j = Math.min(layers.length - 1, Math.max(0, i + delta))
      if (i < 0 || i === j) return {}
      const [l] = layers.splice(i, 1)
      layers.splice(j, 0, l!)
      return { layers }
    })

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    if (!dragId || !dropTarget || dragId === dropTarget.id) return
    editScene((s) => {
      const layers = s.layers.filter((l) => l.id !== dragId)
      const moving = s.layers.find((l) => l.id === dragId)!
      const ti = layers.findIndex((l) => l.id === dropTarget.id)
      // List is shown top-first: "above" in the list = higher index in the array.
      layers.splice(dropTarget.above ? ti + 1 : ti, 0, moving)
      return { layers }
    })
    setDragId(null)
    setDropTarget(null)
  }

  // Animating what is already painted in the photo looks more real than drawing a second fire/steam on top.
  const addMenu: MenuItems = [
    ...LAYER_PRESETS.map((p) => {
      const Icon = LAYER_ICONS[p.type]
      return {
        label: p.label,
        icon: <Icon />,
        onSelect: () => {
          addLayer(p.type, { name: p.name, params: { ...defaultParams(p.type), ...p.params } })
          toast.info(p.hint)
        },
      }
    }),
    'separator' as const,
    ...LAYER_TYPE_ORDER.filter((t) => t !== 'animate').map((type) => {
      const Icon = LAYER_ICONS[type]
      return { label: LAYER_TYPES[type].label, icon: <Icon />, onSelect: () => (type === 'fireLight' ? addFireLight(false) : addLayer(type)) }
    }),
  ]

  const layerMenu = (layer: Layer): MenuItems => [
    { label: 'Renombrar', icon: <Pencil />, onSelect: () => setRenaming(layer.id) },
    {
      label: 'Duplicar',
      icon: <Copy />,
      shortcut: '⌘D',
      onSelect: () =>
        editScene((s) => {
          const i = s.layers.findIndex((l) => l.id === layer.id)
          const copy = duplicateLayer(layer, s.layers)
          const layers = [...s.layers]
          layers.splice(i + 1, 0, copy)
          select({ type: 'layer', id: copy.id })
          return { layers }
        }),
    },
    { label: 'Subir', icon: <ArrowUp />, onSelect: () => move(layer.id, 1) },
    { label: 'Bajar', icon: <ArrowDown />, onSelect: () => move(layer.id, -1) },
    'separator',
    { label: 'Eliminar', icon: <Trash2 />, danger: true, shortcut: '⌫', onSelect: () => removeLayer(layer.id) },
  ]

  const background = project.assets.find((a) => a.id === project.backgroundAssetId)

  const newMask = () => {
    const mask = createMask(project.masks)
    editScene((s) => ({ masks: [...s.masks, mask] }))
    editMask(mask.id)
  }
  const importMask = async () => {
    try {
      const res = await call('masks:importPng', { projectId: project.id })
      if (!res) return
      const mask = createMask(project.masks, { name: res.relativePath.split('/').pop()!.replace(/\.png$/i, ''), rasterRelativePath: res.relativePath })
      editScene((s) => ({ masks: [...s.masks, mask] }))
      select({ type: 'mask', id: mask.id })
      toast.success('Máscara PNG importada')
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }

  return (
    <div className="flex h-full flex-col bg-panel">
      <PanelHeader
        title={`Capas (${project.layers.length})`}
        actions={
          <DropdownMenu items={addMenu}>
            <Button variant="ghost" size="icon-sm" aria-label="Añadir capa">
              <Plus />
            </Button>
          </DropdownMenu>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-1" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
        <ul className="flex flex-col gap-px" data-testid="layer-list">
          {layersTopFirst.map((layer) => {
            const Icon = LAYER_ICONS[layer.type]
            const selected = selection?.type === 'layer' && selection.id === layer.id
            const mask = layer.maskId ? project.masks.find((m) => m.id === layer.maskId) : undefined
            return (
              <ContextMenu key={layer.id} items={layerMenu(layer)}>
                <li
                  draggable={!layer.locked && renaming !== layer.id}
                  onDragStart={(e) => {
                    setDragId(layer.id)
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData('application/x-ambience-layer', layer.id)
                  }}
                  onDragOver={(e) => {
                    if (!dragId) return
                    e.preventDefault()
                    const r = e.currentTarget.getBoundingClientRect()
                    setDropTarget({ id: layer.id, above: e.clientY < r.top + r.height / 2 })
                  }}
                  onDragEnd={() => {
                    setDragId(null)
                    setDropTarget(null)
                  }}
                  onClick={() => select({ type: 'layer', id: layer.id })}
                  onDoubleClick={() => setRenaming(layer.id)}
                  data-testid="layer-row"
                  className={cn(
                    'group flex h-7 cursor-default items-center gap-1.5 rounded px-1.5 text-[11px] hover:bg-hover',
                    selected && 'bg-accent-soft hover:bg-accent-soft',
                    !layer.visible && 'opacity-50',
                    dragId === layer.id && 'opacity-40',
                    dropTarget?.id === layer.id && (dropTarget.above ? 'shadow-[inset_0_2px_0_var(--color-accent)]' : 'shadow-[inset_0_-2px_0_var(--color-accent)]'),
                  )}
                >
                  <button
                    className="text-subtle hover:text-fg"
                    aria-label={layer.visible ? 'Ocultar capa' : 'Mostrar capa'}
                    onClick={(e) => {
                      e.stopPropagation()
                      updateLayer(layer.id, (l) => ({ ...l, visible: !l.visible }))
                    }}
                  >
                    {layer.visible ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
                  </button>
                  <Icon className={cn('size-3.5 shrink-0', selected ? 'text-accent' : 'text-muted')} />
                  <div className="min-w-0 flex-1">
                    {renaming === layer.id ? (
                      <InlineName
                        value={layer.name}
                        onCommit={(name) => {
                          updateLayer(layer.id, (l) => ({ ...l, name }))
                          setRenaming(null)
                        }}
                        onCancel={() => setRenaming(null)}
                      />
                    ) : (
                      <span className="block truncate">{layer.name}</span>
                    )}
                  </div>
                  {mask ? (
                    <Tooltip content={`Máscara: ${mask.name}`}>
                      <Scan className="size-3 text-accent/80" />
                    </Tooltip>
                  ) : null}
                  <button
                    className={cn('text-subtle hover:text-fg', !layer.locked && 'opacity-0 group-hover:opacity-100')}
                    aria-label={layer.locked ? 'Desbloquear' : 'Bloquear'}
                    onClick={(e) => {
                      e.stopPropagation()
                      updateLayer(layer.id, (l) => ({ ...l, locked: !l.locked }))
                    }}
                  >
                    {layer.locked ? <Lock className="size-3" /> : <Unlock className="size-3" />}
                  </button>
                </li>
              </ContextMenu>
            )
          })}
          <li
            onClick={() => select({ type: 'background' })}
            className={cn(
              'flex h-7 cursor-default items-center gap-1.5 rounded px-1.5 text-[11px] hover:bg-hover',
              selection?.type === 'background' && 'bg-accent-soft',
            )}
          >
            <Wallpaper className="ml-5 size-3.5 text-muted" />
            <span className="flex-1 truncate">Fondo{background ? ` · ${background.name}` : ' (sin imagen)'}</span>
            <Lock className="size-3 text-subtle" />
          </li>
        </ul>
        {project.layers.length === 0 ? (
          <p className="px-2 py-3 text-center text-[10px] text-subtle">Añade capas de efectos con el botón +.</p>
        ) : null}
      </div>

      <PanelHeader
        title={`Máscaras (${project.masks.length})`}
        actions={
          <>
            <Tooltip content="Importar máscara PNG">
              <Button variant="ghost" size="icon-sm" aria-label="Importar máscara PNG" onClick={() => void importMask()}>
                <FileImage />
              </Button>
            </Tooltip>
            <Tooltip content="Nueva máscara">
              <Button variant="ghost" size="icon-sm" aria-label="Nueva máscara" onClick={newMask}>
                <Plus />
              </Button>
            </Tooltip>
          </>
        }
      />
      <ul className="max-h-[35%] shrink-0 overflow-y-auto p-1" data-testid="mask-list">
        {project.masks.map((mask) => {
          const users = project.layers.filter((l) => l.maskId === mask.id).length
          const selected = selection?.type === 'mask' && selection.id === mask.id
          return (
            <ContextMenu
              key={mask.id}
              items={[
                { label: 'Editar en el visor', icon: <SquareDashed />, onSelect: () => editMask(mask.id) },
                { label: 'Renombrar', icon: <Pencil />, onSelect: () => setRenaming(mask.id) },
                'separator',
                {
                  label: 'Eliminar',
                  icon: <Trash2 />,
                  danger: true,
                  onSelect: () => {
                    editScene((s) => ({
                      masks: s.masks.filter((m) => m.id !== mask.id),
                      layers: s.layers.map((l) => (l.maskId === mask.id ? { ...l, maskId: undefined } : l)),
                    }))
                    if (editingMaskId === mask.id) editMask(null)
                  },
                },
              ]}
            >
              <li
                onClick={() => select({ type: 'mask', id: mask.id })}
                onDoubleClick={() => editMask(mask.id)}
                className={cn(
                  'flex h-7 cursor-default items-center gap-1.5 rounded px-1.5 text-[11px] hover:bg-hover',
                  selected && 'bg-accent-soft',
                  editingMaskId === mask.id && 'ring-1 ring-inset ring-accent',
                )}
              >
                <Scan className="size-3.5 text-muted" />
                <div className="min-w-0 flex-1">
                  {renaming === mask.id ? (
                    <InlineName
                      value={mask.name}
                      onCommit={(name) => {
                        editScene((s) => ({ masks: s.masks.map((m) => (m.id === mask.id ? { ...m, name } : m)) }))
                        setRenaming(null)
                      }}
                      onCancel={() => setRenaming(null)}
                    />
                  ) : (
                    <span className="block truncate">{mask.name}</span>
                  )}
                </div>
                <span className="text-[10px] text-subtle">{users ? `${users} capa${users > 1 ? 's' : ''}` : 'sin uso'}</span>
              </li>
            </ContextMenu>
          )
        })}
      </ul>
      <FireLightDialog open={fireLightOpen} onOpenChange={setFireLightOpen} onConfirm={() => addFireLight(true)} />
    </div>
  )
}
