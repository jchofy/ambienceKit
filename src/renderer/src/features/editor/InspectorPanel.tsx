import { Dices } from 'lucide-react'
import { useEffect, useState } from 'react'
import { DURATION_PRESETS } from '@shared/schemas/project'
import type { ImageAsset } from '@shared/schemas/project'
import { Button } from '@/components/ui/button'
import { Input, NativeSelect } from '@/components/ui/input'
import { PanelHeader } from '@/components/ui/misc'
import { Tooltip } from '@/components/ui/tooltip'
import { formatDuration } from '@/lib/utils'
import { useLibraryStore } from '@/stores/libraryStore'
import { useProjectStore } from '@/stores/projectStore'
import type { GenerateSeed } from '@/features/generate/GenerateDialog'
import { LibraryInspector } from '@/features/library/LibraryInspector'
import { useEditorStore } from '@/stores/editorStore'
import { AssetInspector } from './AssetInspector'
import { LayerInspector } from './LayerInspector'
import { MaskInspector } from './MaskInspector'
import { AudioTrackInspector } from '@/features/audio/AudioTrackInspector'
import { InspectorRow, InspectorSection } from './InspectorParts'

const RESOLUTIONS = [
  { label: '3840×2160 (4K UHD)', width: 3840, height: 2160 },
  { label: '2560×1440 (1440p)', width: 2560, height: 1440 },
  { label: '1920×1080 (1080p)', width: 1920, height: 1080 },
  { label: '1280×720 (720p)', width: 1280, height: 720 },
]
const FPS_OPTIONS = [24, 25, 30, 50, 60]

/** Text input that commits on blur/Enter, so each keystroke doesn't trigger a save. */
function CommitInput({ value, onCommit, ...props }: { value: string; onCommit: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = () => draft !== value && onCommit(draft)
  return (
    <Input
      {...props}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') setDraft(value)
      }}
    />
  )
}

function BackgroundInspector() {
  const project = useProjectStore((s) => s.project)
  const editScene = useProjectStore((s) => s.editScene)
  if (!project) return null
  const images = project.assets.filter((a) => a.kind === 'image')
  return (
    <InspectorSection title="Fondo">
      <InspectorRow label="Imagen" htmlFor="bg-asset">
        <NativeSelect
          id="bg-asset"
          value={project.backgroundAssetId ?? ''}
          onChange={(e) => editScene(() => ({ backgroundAssetId: e.target.value || undefined }))}
        >
          <option value="">Sin fondo</option>
          {images.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({a.width}×{a.height})
            </option>
          ))}
        </NativeSelect>
      </InspectorRow>
      <p className="text-[10px] text-subtle">El fondo cubre todo el encuadre (recorte centrado). Usa la versión 4K para exportar a 3840×2160.</p>
    </InspectorSection>
  )
}

export function InspectorPanel({ onGenerateVariants }: { onGenerateVariants: (seed: GenerateSeed) => void }) {
  const selection = useEditorStore((s) => s.selection)
  const project = useProjectStore((s) => s.project)
  const patch = useProjectStore((s) => s.patch)
  const library = useLibraryStore((s) => s.index)
  if (!project) return null
  const asset =
    selection?.type === 'asset' ? project.assets.find((a): a is ImageAsset => a.id === selection.id && a.kind === 'image') : undefined
  const libraryItem = selection?.type === 'library' ? library?.items.find((i) => i.id === selection.id) : undefined
  const layer = selection?.type === 'layer' ? project.layers.find((l) => l.id === selection.id) : undefined
  const mask = selection?.type === 'mask' ? project.masks.find((m) => m.id === selection.id) : undefined
  const track = selection?.type === 'audioTrack' ? project.audioTracks.find((t) => t.id === selection.id) : undefined
  const resKey = `${project.resolution.width}x${project.resolution.height}`
  const presetMatch = DURATION_PRESETS.some((d) => d.seconds === project.durationSec)

  return (
    <div className="flex h-full flex-col bg-panel">
      <PanelHeader title="Inspector" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {selection?.type === 'asset' && asset ? <AssetInspector asset={asset} onGenerateVariants={onGenerateVariants} /> : null}
        {selection?.type === 'library' && libraryItem ? <LibraryInspector item={libraryItem} /> : null}
        {selection?.type === 'layer' && layer ? <LayerInspector key={layer.id} layer={layer} /> : null}
        {selection?.type === 'mask' && mask ? <MaskInspector mask={mask} /> : null}
        {selection?.type === 'audioTrack' && track ? <AudioTrackInspector key={track.id} track={track} /> : null}
        {selection?.type === 'background' ? <BackgroundInspector /> : null}
        <InspectorSection title="Proyecto">
          <InspectorRow label="Nombre" htmlFor="insp-name">
            <CommitInput
              id="insp-name"
              maxLength={120}
              value={project.name}
              onCommit={(v) => v.trim() && patch({ name: v.trim() })}
            />
          </InspectorRow>
          <InspectorRow label="Duración" htmlFor="insp-duration">
            <div className="flex gap-1">
              <NativeSelect
                id="insp-duration"
                value={presetMatch ? String(project.durationSec) : 'custom'}
                onChange={(e) => e.target.value !== 'custom' && patch({ durationSec: Number(e.target.value) })}
              >
                {DURATION_PRESETS.map((d) => (
                  <option key={d.seconds} value={d.seconds}>
                    {d.label}
                  </option>
                ))}
                <option value="custom">Personalizada</option>
              </NativeSelect>
              <Tooltip content="Duración en segundos">
                <CommitInput
                  className="w-20 font-mono"
                  type="number"
                  min={1}
                  max={43200}
                  value={String(project.durationSec)}
                  onCommit={(v) => {
                    const n = Number(v)
                    if (Number.isFinite(n) && n >= 1 && n <= 43200) patch({ durationSec: n })
                  }}
                  aria-label="Duración en segundos"
                />
              </Tooltip>
            </div>
          </InspectorRow>
          <InspectorRow label="Resolución" htmlFor="insp-res">
            <NativeSelect
              id="insp-res"
              value={resKey}
              onChange={(e) => {
                const r = RESOLUTIONS.find((x) => `${x.width}x${x.height}` === e.target.value)
                if (r) patch({ resolution: { width: r.width, height: r.height } })
              }}
            >
              {RESOLUTIONS.map((r) => (
                <option key={r.label} value={`${r.width}x${r.height}`}>
                  {r.label}
                </option>
              ))}
              {!RESOLUTIONS.some((r) => `${r.width}x${r.height}` === resKey) ? (
                <option value={resKey}>{resKey}</option>
              ) : null}
            </NativeSelect>
          </InspectorRow>
          <InspectorRow label="FPS" htmlFor="insp-fps">
            <NativeSelect id="insp-fps" value={project.fps} onChange={(e) => patch({ fps: Number(e.target.value) })}>
              {FPS_OPTIONS.map((f) => (
                <option key={f} value={f}>
                  {f} fps
                </option>
              ))}
            </NativeSelect>
          </InspectorRow>
          <InspectorRow label="Semilla" htmlFor="insp-seed">
            <div className="flex gap-1">
              <CommitInput
                id="insp-seed"
                className="font-mono"
                type="number"
                min={0}
                value={String(project.seed)}
                onCommit={(v) => {
                  const n = Number(v)
                  if (Number.isInteger(n) && n >= 0 && n <= 0xffffffff) patch({ seed: n })
                }}
              />
              <Tooltip content="Semilla aleatoria nueva">
                <Button
                  size="icon"
                  aria-label="Semilla aleatoria"
                  onClick={() => patch({ seed: crypto.getRandomValues(new Uint32Array(1))[0] ?? 0 })}
                >
                  <Dices />
                </Button>
              </Tooltip>
            </div>
          </InspectorRow>
          <p className="text-[10px] text-subtle">
            {formatDuration(project.durationSec)} · {Math.round(project.durationSec * project.fps).toLocaleString('es-ES')}{' '}
            fotogramas
          </p>
        </InspectorSection>

      </div>
    </div>
  )
}
