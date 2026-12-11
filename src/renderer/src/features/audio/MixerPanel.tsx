import { CloudLightning, Film, Music, Plus, Trash2, Waves } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { audibleTracks, clipSounds } from '@shared/engine/audioPlan'
import type { ClipSound } from '@shared/engine/audioPlan'
import { audioTrackSchema } from '@shared/schemas/project'
import type { AudioAsset, AudioTrack, Project } from '@shared/schemas/project'
import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/input'
import { DropdownMenu } from '@/components/ui/menu'
import { EmptyState, PanelHeader } from '@/components/ui/misc'
import { Tooltip } from '@/components/ui/tooltip'
import { call, errorMessage } from '@/lib/api'
import { cn } from '@/lib/utils'
import { getAudioEngine, useAudioPreview } from '@/audio/preview'
import { clipKey } from '@/audio/AudioEngine'
import type { Levels } from '@/audio/AudioEngine'
import { useEditorStore } from '@/stores/editorStore'
import { useProjectStore } from '@/stores/projectStore'
import { useTransportStore } from '@/stores/transportStore'

export function audioAssets(project: Project): AudioAsset[] {
  return project.assets.filter((a): a is AudioAsset => a.kind === 'audio')
}

export function newTrack(project: Project, type: AudioTrack['type']): AudioTrack {
  const lightning = [...project.layers].reverse().find((l) => l.type === 'lightning')
  return audioTrackSchema.parse({
    id: crypto.randomUUID(),
    name: type === 'thunder' ? 'Truenos' : 'Ambiente',
    type,
    syncWith: type === 'thunder' ? (lightning?.id ?? '') : '',
    volumeDb: type === 'thunder' ? -3 : -6,
    seed: crypto.getRandomValues(new Uint32Array(1))[0] ?? 1,
  })
}

export function useEditTrack() {
  const editScene = useProjectStore((s) => s.editScene)
  return (id: string, fn: (t: AudioTrack) => AudioTrack, coalesce?: string) =>
    editScene((s) => ({ audioTracks: s.audioTracks.map((t) => (t.id === id ? fn(t) : t)) }), coalesce)
}

export async function importSounds(filePaths?: string[]): Promise<AudioAsset[]> {
  let imported: AudioAsset[] = []
  try {
    await useProjectStore.getState().mutate(async (projectId) => {
      const r = await call('assets:importAudio', filePaths ? { projectId, filePaths } : { projectId })
      imported = r.imported
      if (r.imported.length) toast.success(`${r.imported.length} sonido(s) importado(s)`)
      for (const f of r.failed) toast.error(`${f.file}: ${f.error}`)
      return r.project
    })
  } catch (e) {
    toast.error(errorMessage(e))
  }
  return imported
}

/** Peak overview drawn as mirrored bars, resampled to `bars` columns. */
export function Waveform({ peaks, bars = 160, className }: { peaks: number[]; bars?: number; className?: string }) {
  if (!peaks.length) return <div className={cn('h-full w-full rounded-sm bg-bg', className)} />
  const cols = Array.from({ length: bars }, (_, i) => {
    const from = Math.floor((i / bars) * peaks.length)
    const to = Math.max(from + 1, Math.floor(((i + 1) / bars) * peaks.length))
    return Math.max(...peaks.slice(from, to))
  })
  const d = cols.map((p, i) => `M${i + 0.5} ${50 - p * 48}V${50 + p * 48}`).join('')
  return (
    <svg viewBox={`0 0 ${bars} 100`} preserveAspectRatio="none" className={cn('h-full w-full rounded-sm bg-bg', className)} data-testid="waveform">
      <path d={d} stroke="var(--color-accent)" strokeOpacity={0.75} strokeWidth={0.7} vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** Horizontal level meter (−60…0 dBFS). */
export function Meter({ db, className }: { db: number | undefined; className?: string }) {
  const v = db === undefined || !Number.isFinite(db) ? 0 : Math.min(1, Math.max(0, (db + 60) / 60))
  return (
    <div className={cn('relative h-1.5 w-full overflow-hidden rounded-full bg-raised', className)} title={db !== undefined && Number.isFinite(db) ? `${db.toFixed(1)} dBFS` : 'silencio'}>
      <div
        className={cn('absolute inset-y-0 left-0 rounded-full', v > 0.95 ? 'bg-danger' : v > 0.8 ? 'bg-warning' : 'bg-success')}
        style={{ width: `${v * 100}%` }}
      />
    </div>
  )
}

/** Live levels from the preview mix while playing (≈ 20 updates/s). */
function useLevels(): Levels | null {
  const playing = useTransportStore((s) => s.playing)
  const [levels, setLevels] = useState<Levels | null>(null)
  useEffect(() => {
    if (!playing) {
      setLevels(null)
      return
    }
    const id = setInterval(() => setLevels(getAudioEngine().levels()), 50)
    return () => clearInterval(id)
  }, [playing])
  return levels
}

const dbLabel = (db: number) => (db <= -60 ? '−∞' : `${db > 0 ? '+' : ''}${db.toFixed(0)}`)

function TrackRow({ track, project, level, selected }: { track: AudioTrack; project: Project; level: number | undefined; selected: boolean }) {
  const edit = useEditTrack()
  const editScene = useProjectStore((s) => s.editScene)
  const select = useEditorStore((s) => s.select)
  const sounds = audioAssets(project)
  const asset = sounds.find((a) => a.id === track.assetId)
  const lightning = project.layers.find((l) => l.id === track.syncWith)
  const audible = audibleTracks(project).some((t) => t.id === track.id)
  const Icon = track.type === 'thunder' ? CloudLightning : Waves
  return (
    <li
      className={cn(
        'grid cursor-default grid-cols-[150px_minmax(80px,1fr)_150px_96px_auto_80px_auto] items-center gap-2 rounded-md px-2 py-1 hover:bg-hover',
        selected && 'bg-accent/15 hover:bg-accent/20',
        !audible && 'opacity-60',
      )}
      onClick={() => select({ type: 'audioTrack', id: track.id })}
      data-testid="audio-track"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <Icon className="size-3.5 shrink-0 text-muted" />
        <span className="truncate text-[11px] font-medium" title={track.name}>
          {track.name}
        </span>
      </div>
      <div className="flex h-7 min-w-0 items-center gap-1.5">
        {track.type === 'ambient' ? (
          <>
            <NativeSelect
              aria-label="Sonido"
              className="w-36 shrink-0"
              value={track.assetId}
              onChange={(e) => {
                const a = sounds.find((s) => s.id === e.target.value)
                edit(track.id, (t) => ({ ...t, assetId: e.target.value, name: t.name === 'Ambiente' && a ? a.name.replace(/\.[^.]+$/, '') : t.name }))
              }}
            >
              <option value="">— Elegir sonido —</option>
              {sounds.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </NativeSelect>
            {asset ? <Waveform peaks={asset.peaks} className="h-6" /> : <span className="text-[10px] text-subtle">sin sonido</span>}
          </>
        ) : (
          <span className="truncate text-[10px] text-subtle">
            {track.assetIds.length} sonido(s) · {lightning ? `sigue a «${lightning.name}»` : 'sin capa de relámpagos'}
          </span>
        )}
      </div>
      <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
        <input
          type="range"
          aria-label="Volumen"
          min={-60}
          max={12}
          step={0.5}
          value={track.volumeDb}
          onChange={(e) => edit(track.id, (t) => ({ ...t, volumeDb: Number(e.target.value) }), `${track.id}:vol`)}
          onDoubleClick={() => edit(track.id, (t) => ({ ...t, volumeDb: 0 }))}
          className="h-1 w-full cursor-pointer accent-[var(--color-accent)]"
        />
        <span className="w-7 text-right font-mono text-[10px] text-muted">{dbLabel(track.volumeDb)}</span>
      </div>
      <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
        <span className="text-[9px] text-subtle">I</span>
        <input
          type="range"
          aria-label="Pan"
          min={-1}
          max={1}
          step={0.05}
          value={track.pan}
          onChange={(e) => edit(track.id, (t) => ({ ...t, pan: Number(e.target.value) }), `${track.id}:pan`)}
          onDoubleClick={() => edit(track.id, (t) => ({ ...t, pan: 0 }))}
          className="h-1 w-full cursor-pointer accent-[var(--color-accent)]"
        />
        <span className="text-[9px] text-subtle">D</span>
      </div>
      <div className="flex gap-0.5" onClick={(e) => e.stopPropagation()}>
        <Tooltip content="Silenciar">
          <Button
            size="icon-sm"
            variant={track.muted ? 'primary' : 'ghost'}
            aria-label="Silenciar"
            aria-pressed={track.muted}
            onClick={() => edit(track.id, (t) => ({ ...t, muted: !t.muted }))}
            className="font-mono text-[10px]"
          >
            M
          </Button>
        </Tooltip>
        <Tooltip content="Solo">
          <Button
            size="icon-sm"
            variant={track.solo ? 'primary' : 'ghost'}
            aria-label="Solo"
            aria-pressed={track.solo}
            onClick={() => edit(track.id, (t) => ({ ...t, solo: !t.solo }))}
            className="font-mono text-[10px]"
          >
            S
          </Button>
        </Tooltip>
      </div>
      <Meter db={level} />
      <Tooltip content="Eliminar pista">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Eliminar pista"
          onClick={(e) => {
            e.stopPropagation()
            editScene((s) => ({ audioTracks: s.audioTracks.filter((t) => t.id !== track.id) }))
          }}
        >
          <Trash2 />
        </Button>
      </Tooltip>
    </li>
  )
}

/** A video layer's own sound: on by default, muted or levelled from here or from the layer inspector. */
function ClipRow({ clip, level }: { clip: ClipSound; level: number | undefined }) {
  const editScene = useProjectStore((s) => s.editScene)
  const select = useEditorStore((s) => s.select)
  const setParam = (key: string, value: number | boolean, coalesce?: string) =>
    editScene((s) => ({ layers: s.layers.map((l) => (l.id === clip.layerId ? { ...l, params: { ...l.params, [key]: value } } : l)) }), coalesce)
  return (
    <li
      className={cn(
        'grid cursor-default grid-cols-[150px_minmax(80px,1fr)_150px_96px_auto_80px_auto] items-center gap-2 rounded-md px-2 py-1 hover:bg-hover',
        clip.muted && 'opacity-60',
      )}
      onClick={() => select({ type: 'layer', id: clip.layerId })}
      data-testid="clip-sound"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <Film className="size-3.5 shrink-0 text-muted" />
        <span className="truncate text-[11px] font-medium" title={`Sonido del clip de la capa «${clip.name}»`}>
          {clip.name}
        </span>
      </div>
      <span className="truncate text-[10px] text-subtle">Sonido del clip · sincronizado con la imagen</span>
      <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
        <input
          type="range"
          aria-label="Volumen"
          min={-60}
          max={12}
          step={0.5}
          value={clip.volumeDb}
          onChange={(e) => setParam('soundVolume', Number(e.target.value), `${clip.layerId}:p:soundVolume`)}
          onDoubleClick={() => setParam('soundVolume', 0)}
          className="h-1 w-full cursor-pointer accent-[var(--color-accent)]"
        />
        <span className="w-7 text-right font-mono text-[10px] text-muted">{dbLabel(clip.volumeDb)}</span>
      </div>
      <span />
      <div className="flex gap-0.5" onClick={(e) => e.stopPropagation()}>
        <Tooltip content={clip.muted ? 'Activar el sonido del clip' : 'Silenciar el sonido del clip'}>
          <Button
            size="icon-sm"
            variant={clip.muted ? 'primary' : 'ghost'}
            aria-label="Silenciar"
            aria-pressed={clip.muted}
            onClick={() => setParam('soundMuted', !clip.muted)}
            className="font-mono text-[10px]"
          >
            M
          </Button>
        </Tooltip>
      </div>
      <Meter db={level} />
      <span />
    </li>
  )
}

export function MixerPanel() {
  useAudioPreview()
  const project = useProjectStore((s) => s.project)
  const editScene = useProjectStore((s) => s.editScene)
  const selection = useEditorStore((s) => s.selection)
  const select = useEditorStore((s) => s.select)
  const levels = useLevels()
  if (!project) return null
  const master = project.audioMaster
  const clips = clipSounds(project, null, true)
  const addTrack = (type: AudioTrack['type']) => {
    const track = newTrack(project, type)
    if (type === 'thunder' && !track.syncWith) toast.info('Añade también una capa de Relámpagos: los truenos suenan tras cada destello')
    editScene((s) => ({ audioTracks: [...s.audioTracks, track] }))
    select({ type: 'audioTrack', id: track.id })
  }
  const setMaster = (patch: Partial<typeof master>, coalesce?: string) => editScene((s) => ({ audioMaster: { ...s.audioMaster, ...patch } }), coalesce)

  return (
    <div className="flex h-full flex-col bg-panel">
      <PanelHeader
        title={`Audio (${project.audioTracks.length + clips.length})`}
        actions={
          <>
            <Tooltip content="Importar sonidos (lluvia, chimenea, viento, truenos…)">
              <Button variant="ghost" size="icon-sm" aria-label="Importar sonidos" onClick={() => void importSounds()}>
                <Music />
              </Button>
            </Tooltip>
            <DropdownMenu
              items={[
                { label: 'Pista de ambiente', icon: <Waves />, onSelect: () => addTrack('ambient') },
                { label: 'Truenos (siguen a los relámpagos)', icon: <CloudLightning />, onSelect: () => addTrack('thunder') },
              ]}
            >
              <Button variant="ghost" size="icon-sm" aria-label="Añadir pista">
                <Plus />
              </Button>
            </DropdownMenu>
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {clips.length ? (
          <ul className="mb-0.5 flex flex-col gap-0.5" data-testid="clip-sounds">
            {clips.map((c) => (
              <ClipRow key={c.layerId} clip={c} level={levels?.tracks[clipKey(c)]} />
            ))}
          </ul>
        ) : null}
        {project.audioTracks.length === 0 && clips.length === 0 ? (
          <EmptyState icon={<Waves />} title="Sin pistas de audio">
            Importa sonidos (o añádelos desde la Biblioteca) y crea una pista de ambiente. Los truenos suenan tras cada destello de una
            capa de Relámpagos.
          </EmptyState>
        ) : (
          <ul className="flex flex-col gap-0.5" data-testid="audio-tracks">
            {project.audioTracks.map((t) => (
              <TrackRow
                key={t.id}
                track={t}
                project={project}
                level={levels?.tracks[t.id]}
                selected={selection?.type === 'audioTrack' && selection.id === t.id}
              />
            ))}
          </ul>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-3 border-t border-border bg-panel-2 px-3 py-1.5 text-[10px] text-muted">
        <span className="font-semibold uppercase tracking-wider text-subtle">Máster</span>
        <label className="flex items-center gap-1.5">
          Volumen
          <input
            type="range"
            aria-label="Volumen máster"
            min={-30}
            max={6}
            step={0.5}
            value={master.volumeDb}
            onChange={(e) => setMaster({ volumeDb: Number(e.target.value) }, 'master:vol')}
            onDoubleClick={() => setMaster({ volumeDb: 0 })}
            className="h-1 w-28 cursor-pointer accent-[var(--color-accent)]"
          />
          <span className="w-7 font-mono">{dbLabel(master.volumeDb)}</span>
        </label>
        <label className="flex items-center gap-1">
          Fundido inicial
          <input
            type="number"
            min={0}
            max={60}
            step={0.5}
            value={master.fadeInSec}
            onChange={(e) => setMaster({ fadeInSec: Math.min(60, Math.max(0, Number(e.target.value) || 0)) }, 'master:fin')}
            className="h-5 w-12 rounded border border-border bg-bg px-1 text-right font-mono"
          />
          s
        </label>
        <label className="flex items-center gap-1">
          final
          <input
            type="number"
            min={0}
            max={60}
            step={0.5}
            value={master.fadeOutSec}
            onChange={(e) => setMaster({ fadeOutSec: Math.min(60, Math.max(0, Number(e.target.value) || 0)) }, 'master:fout')}
            className="h-5 w-12 rounded border border-border bg-bg px-1 text-right font-mono"
          />
          s
        </label>
        <span className="text-subtle">(solo en el vídeo largo; el bucle empalma sin fundido)</span>
        <Meter db={levels?.master} className="ml-auto w-40" />
      </div>
    </div>
  )
}
