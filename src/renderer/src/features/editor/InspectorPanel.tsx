import { Dices, FolderSearch } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { DURATION_PRESETS } from '@shared/schemas/project'
import type { ImageAsset } from '@shared/schemas/project'
import { Button } from '@/components/ui/button'
import { Input, Label, NativeSelect } from '@/components/ui/input'
import { PanelHeader } from '@/components/ui/misc'
import { Tooltip } from '@/components/ui/tooltip'
import { call } from '@/lib/api'
import { formatBytes, formatDate, formatDuration } from '@/lib/utils'
import { useProjectStore } from '@/stores/projectStore'
import { upscaleBadge } from './AssetPanel'

const RESOLUTIONS = [
  { label: '3840×2160 (4K UHD)', width: 3840, height: 2160 },
  { label: '2560×1440 (1440p)', width: 2560, height: 1440 },
  { label: '1920×1080 (1080p)', width: 1920, height: 1080 },
  { label: '1280×720 (720p)', width: 1280, height: 720 },
]
const FPS_OPTIONS = [24, 25, 30, 50, 60]

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-b border-border px-3 py-2.5">
      <h3 className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-subtle">{title}</h3>
      <div className="flex flex-col gap-2">{children}</div>
    </section>
  )
}

function Row({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[88px_1fr] items-center gap-2">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  )
}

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

export function InspectorPanel({ selectedAssetId }: { selectedAssetId: string | null }) {
  const project = useProjectStore((s) => s.project)
  const patch = useProjectStore((s) => s.patch)
  if (!project) return null
  const asset = project.assets.find((a): a is ImageAsset => a.id === selectedAssetId && a.kind === 'image')
  const resKey = `${project.resolution.width}x${project.resolution.height}`
  const presetMatch = DURATION_PRESETS.some((d) => d.seconds === project.durationSec)

  return (
    <div className="flex h-full flex-col bg-panel">
      <PanelHeader title="Inspector" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Section title="Proyecto">
          <Row label="Nombre" htmlFor="insp-name">
            <CommitInput
              id="insp-name"
              maxLength={120}
              value={project.name}
              onCommit={(v) => v.trim() && patch({ name: v.trim() })}
            />
          </Row>
          <Row label="Duración" htmlFor="insp-duration">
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
          </Row>
          <Row label="Resolución" htmlFor="insp-res">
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
          </Row>
          <Row label="FPS" htmlFor="insp-fps">
            <NativeSelect id="insp-fps" value={project.fps} onChange={(e) => patch({ fps: Number(e.target.value) })}>
              {FPS_OPTIONS.map((f) => (
                <option key={f} value={f}>
                  {f} fps
                </option>
              ))}
            </NativeSelect>
          </Row>
          <Row label="Semilla" htmlFor="insp-seed">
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
          </Row>
          <p className="text-[10px] text-subtle">
            {formatDuration(project.durationSec)} · {Math.round(project.durationSec * project.fps).toLocaleString('es-ES')}{' '}
            fotogramas
          </p>
        </Section>

        {asset ? (
          <Section title="Imagen seleccionada">
            <Row label="Archivo">
              <span className="truncate text-[11px]" title={asset.name}>
                {asset.name}
              </span>
            </Row>
            <Row label="Resolución">
              <span className="font-mono text-[11px]">
                {asset.width}×{asset.height}
              </span>
            </Row>
            <Row label="Formato">
              <span className="text-[11px] uppercase">
                {asset.format} · {formatBytes(asset.sizeBytes)}
              </span>
            </Row>
            <Row label="Importada">
              <span className="text-[11px]">{formatDate(asset.importedAt)}</span>
            </Row>
            <Row label="Escalado">
              <span>{upscaleBadge(asset)}</span>
            </Row>
            <div className="flex gap-1">
              <Button
                size="sm"
                disabled={project.backgroundAssetId === asset.id}
                onClick={() => patch({ backgroundAssetId: asset.id })}
              >
                Usar como fondo
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void call('assets:reveal', { projectId: project.id, relativePath: asset.relativePath })}
              >
                <FolderSearch /> Mostrar
              </Button>
            </div>
          </Section>
        ) : null}
      </div>
    </div>
  )
}
