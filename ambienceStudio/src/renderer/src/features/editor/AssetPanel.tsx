import { Film, FolderSearch, ImageIcon, ImagePlus, Trash2, Video, Wallpaper } from 'lucide-react'
import { toast } from 'sonner'
import { useState } from 'react'
import type { DragEvent } from 'react'
import { projectMediaUrl } from '@shared/ipc'
import type { ImageAsset, VideoAsset } from '@shared/schemas/project'
import { Button } from '@/components/ui/button'
import { ContextMenu } from '@/components/ui/menu'
import { Badge, EmptyState, PanelHeader } from '@/components/ui/misc'
import { Tooltip } from '@/components/ui/tooltip'
import { call, errorMessage } from '@/lib/api'
import { formatDuration } from '@/lib/utils'
import { cn } from '@/lib/utils'
import { audioAssets, importSounds, Waveform } from '@/features/audio/MixerPanel'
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
  if (asset.litOf) return <Badge tone="accent">Luz de chimenea</Badge>
  if (asset.source === 'upscaled') return <Badge tone="accent">4K</Badge>
  if (asset.upscaleStatus === 'done') return <Badge tone="success">4K listo</Badge>
  return <Badge tone="warning">Escalado pendiente</Badge>
}

export function AssetPanel({ selectedAssetId, onSelect }: { selectedAssetId: string | null; onSelect: (id: string) => void }) {
  const project = useProjectStore((s) => s.project)
  const editScene = useProjectStore((s) => s.editScene)
  const importImages = useImportImages()
  const drop = useFileDrop((paths) => {
    const isVideo = (p: string) => /\.(mp4|mov|webm|mkv|m4v)$/i.test(p)
    const isAudio = (p: string) => /\.(wav|flac|mp3|ogg|m4a|aac|aiff?)$/i.test(p)
    const vids = paths.filter(isVideo)
    const sounds = paths.filter(isAudio)
    const imgs = paths.filter((p) => !isVideo(p) && !isAudio(p))
    if (imgs.length) void importImages(imgs)
    if (vids.length) void importVideos(vids)
    if (sounds.length) void importSounds(sounds)
  })
  if (!project) return null
  const images = project.assets.filter((a): a is ImageAsset => a.kind === 'image')
  const videos = project.assets.filter((a): a is VideoAsset => a.kind === 'video')
  const sounds = audioAssets(project)
  const importVideos = async (filePaths?: string[]) => {
    try {
      const store = useProjectStore.getState()
      const res = await store.mutate(async (projectId) => {
        const r = await call('assets:importVideos', filePaths ? { projectId, filePaths } : { projectId })
        if (r.imported.length) toast.success(`${r.imported.length} vídeo(s) importado(s)`)
        for (const f of r.failed) toast.error(`${f.file}: ${f.error}`)
        return r.project
      })
      return res
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }

  return (
    <div className={cn('flex h-full flex-col bg-panel', drop.over && 'ring-1 ring-inset ring-accent')} {...drop.props}>
      <PanelHeader
        title={`Imágenes (${images.length})`}
        actions={
          <>
            <Tooltip content="Importar vídeos (p. ej. clips de fuego)">
              <Button variant="ghost" size="icon-sm" onClick={() => void importVideos()} aria-label="Importar vídeos">
                <Video />
              </Button>
            </Tooltip>
            <Tooltip content="Importar imágenes" shortcut="⌘I">
              <Button variant="ghost" size="icon-sm" onClick={() => void importImages()} aria-label="Importar imágenes">
                <ImagePlus />
              </Button>
            </Tooltip>
          </>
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
                    onSelect: () => editScene(() => ({ backgroundAssetId: asset.id })),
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
                  onDoubleClick={() => editScene(() => ({ backgroundAssetId: asset.id }))}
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
        {videos.length ? (
          <>
            <p className="mt-3 mb-1 px-1 text-[10px] font-semibold uppercase tracking-wider text-subtle">Vídeos ({videos.length})</p>
            <ul className="flex flex-col gap-1" data-testid="video-list">
              {videos.map((v) => (
                <ContextMenu
                  key={v.id}
                  items={[
                    {
                      label: 'Mostrar en Finder',
                      icon: <FolderSearch />,
                      onSelect: () => void call('assets:reveal', { projectId: project.id, relativePath: v.relativePath }),
                    },
                    {
                      label: 'Eliminar del proyecto',
                      icon: <Trash2 />,
                      danger: true,
                      onSelect: () =>
                        void useProjectStore
                          .getState()
                          .mutate((projectId) => call('assets:delete', { projectId, assetId: v.id }))
                          .catch((e) => toast.error(errorMessage(e))),
                    },
                  ]}
                >
                  <li className="flex cursor-default gap-2 rounded-md p-1.5 hover:bg-hover">
                    <div className="flex aspect-video w-20 shrink-0 items-center justify-center rounded-sm bg-bg text-subtle">
                      <Film className="size-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11px] font-medium" title={v.name}>
                        {v.name}
                      </p>
                      <p className="font-mono text-[10px] text-subtle">
                        {v.width}×{v.height} · {Math.round(v.fps)} fps · {formatDuration(v.durationSec)}
                        {v.seamlessLoop ? ' · bucle perfecto' : ''}
                      </p>
                    </div>
                  </li>
                </ContextMenu>
              ))}
            </ul>
          </>
        ) : null}
        {sounds.length ? (
          <>
            <p className="mt-3 mb-1 px-1 text-[10px] font-semibold uppercase tracking-wider text-subtle">Sonidos ({sounds.length})</p>
            <ul className="flex flex-col gap-1" data-testid="sound-list">
              {sounds.map((a) => (
                <ContextMenu
                  key={a.id}
                  items={[
                    {
                      label: 'Mostrar en Finder',
                      icon: <FolderSearch />,
                      onSelect: () => void call('assets:reveal', { projectId: project.id, relativePath: a.relativePath }),
                    },
                    {
                      label: 'Eliminar del proyecto',
                      icon: <Trash2 />,
                      danger: true,
                      onSelect: () =>
                        void useProjectStore
                          .getState()
                          .mutate((projectId) => call('assets:delete', { projectId, assetId: a.id }))
                          .catch((e) => toast.error(errorMessage(e))),
                    },
                  ]}
                >
                  <li className="flex cursor-default gap-2 rounded-md p-1.5 hover:bg-hover">
                    <div className="h-8 w-20 shrink-0">
                      <Waveform peaks={a.peaks} bars={60} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11px] font-medium" title={a.name}>
                        {a.name}
                      </p>
                      <p className="font-mono text-[10px] text-subtle">
                        {formatDuration(a.durationSec)} · {a.channels === 1 ? 'mono' : 'estéreo'} · {Math.round(a.sampleRate / 1000)} kHz
                        {a.loopRelativePath ? ' · bucle perfecto' : ''}
                      </p>
                    </div>
                  </li>
                </ContextMenu>
              ))}
            </ul>
          </>
        ) : null}
      </div>
    </div>
  )
}
