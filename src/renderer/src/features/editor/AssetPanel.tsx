import { FolderSearch, ImageIcon, ImagePlus, Wallpaper } from 'lucide-react'
import { useState } from 'react'
import type { DragEvent } from 'react'
import { projectMediaUrl } from '@shared/ipc'
import type { ImageAsset } from '@shared/schemas/project'
import { Button } from '@/components/ui/button'
import { ContextMenu } from '@/components/ui/menu'
import { Badge, EmptyState, PanelHeader } from '@/components/ui/misc'
import { Tooltip } from '@/components/ui/tooltip'
import { call } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useProjectStore } from '@/stores/projectStore'
import { useImportImages } from './useImportImages'

export function useFileDrop(onFiles: (paths: string[]) => void) {
  const [over, setOver] = useState(false)
  return {
    over,
    props: {
      onDragOver: (e: DragEvent) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setOver(true)
        }
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent) => {
        e.preventDefault()
        setOver(false)
        const paths = Array.from(e.dataTransfer.files)
          .map((f) => window.ambience.getPathForFile(f))
          .filter(Boolean)
        if (paths.length) onFiles(paths)
      },
    },
  }
}

export function upscaleBadge(asset: ImageAsset) {
  if (asset.source === 'upscaled') return <Badge tone="accent">4K</Badge>
  if (asset.upscaleStatus === 'done') return <Badge tone="success">4K listo</Badge>
  return <Badge tone="warning">Escalado pendiente</Badge>
}

export function AssetPanel({ selectedAssetId, onSelect }: { selectedAssetId: string | null; onSelect: (id: string) => void }) {
  const project = useProjectStore((s) => s.project)
  const patch = useProjectStore((s) => s.patch)
  const importImages = useImportImages()
  const drop = useFileDrop((paths) => void importImages(paths))
  if (!project) return null
  const images = project.assets.filter((a): a is ImageAsset => a.kind === 'image')

  return (
    <div className={cn('flex h-full flex-col bg-panel', drop.over && 'ring-1 ring-inset ring-accent')} {...drop.props}>
      <PanelHeader
        title={`Imágenes (${images.length})`}
        actions={
          <Tooltip content="Importar imágenes" shortcut="⌘I">
            <Button variant="ghost" size="icon-sm" onClick={() => void importImages()} aria-label="Importar imágenes">
              <ImagePlus />
            </Button>
          </Tooltip>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {images.length === 0 ? (
          <EmptyState icon={<ImageIcon />} title="Sin imágenes">
            Arrastra aquí imágenes PNG, JPEG o WebP, o usa el botón de importar.
          </EmptyState>
        ) : (
          <ul className="flex flex-col gap-1" data-testid="asset-list">
            {images.map((asset) => (
              <ContextMenu
                key={asset.id}
                items={[
                  {
                    label: 'Usar como fondo',
                    icon: <Wallpaper />,
                    disabled: project.backgroundAssetId === asset.id,
                    onSelect: () => patch({ backgroundAssetId: asset.id }),
                  },
                  {
                    label: 'Mostrar en Finder',
                    icon: <FolderSearch />,
                    onSelect: () => void call('assets:reveal', { projectId: project.id, relativePath: asset.relativePath }),
                  },
                ]}
              >
                <li
                  tabIndex={0}
                  onClick={() => onSelect(asset.id)}
                  onDoubleClick={() => patch({ backgroundAssetId: asset.id })}
                  className={cn(
                    'flex cursor-default gap-2 rounded-md border border-transparent p-1.5 hover:bg-hover',
                    selectedAssetId === asset.id && 'border-accent/50 bg-accent-soft',
                  )}
                >
                  <img
                    src={projectMediaUrl(project.id, asset.relativePath)}
                    alt=""
                    loading="lazy"
                    draggable={false}
                    className="aspect-video w-20 shrink-0 rounded-sm bg-bg object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-medium" title={asset.name}>
                      {asset.name}
                    </p>
                    <p className="font-mono text-[10px] text-subtle" data-testid="asset-resolution">
                      {asset.width}×{asset.height}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {asset.source === 'generated' ? <Badge tone="accent">IA</Badge> : null}
                      {upscaleBadge(asset)}
                      {project.backgroundAssetId === asset.id ? <Badge tone="accent">Fondo</Badge> : null}
                    </div>
                  </div>
                </li>
              </ContextMenu>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
