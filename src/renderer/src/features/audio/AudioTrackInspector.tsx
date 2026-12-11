import { Music } from 'lucide-react'
import type { AudioTrack } from '@shared/schemas/project'
import { Button } from '@/components/ui/button'
import { Input, NativeSelect } from '@/components/ui/input'
import { useProjectStore } from '@/stores/projectStore'
import { InspectorSection } from '@/features/editor/InspectorParts'
import { NumberSlider, ParamRow } from '@/features/editor/ParamControls'
import { audioAssets, importSounds, useEditTrack, Waveform } from './MixerPanel'

export function AudioTrackInspector({ track }: { track: AudioTrack }) {
  const project = useProjectStore((s) => s.project)
  const edit = useEditTrack()
  if (!project) return null
  const sounds = audioAssets(project)
  const set = (patch: Partial<AudioTrack>, key?: string) => edit(track.id, (t) => ({ ...t, ...patch }), key ? `${track.id}:${key}` : undefined)
  const asset = sounds.find((a) => a.id === track.assetId)
  const lightnings = project.layers.filter((l) => l.type === 'lightning')

  return (
    <>
      <InspectorSection title={track.type === 'thunder' ? 'Pista · Truenos' : 'Pista · Ambiente'}>
        <p className="text-[10px] leading-snug text-subtle">
          {track.type === 'thunder'
            ? 'Cada destello de la capa de relámpagos dispara uno de estos sonidos, más tarde y más apagado cuanto más lejos esté la tormenta. Suena igual en la vista previa y en el render.'
            : 'El sonido se repite sin corte durante todo el vídeo (el vídeo largo no repite el audio cada minuto como la imagen: el ambiente sigue su propio bucle).'}
        </p>
        <ParamRow label="Nombre" htmlFor="track-name">
          <Input id="track-name" value={track.name} maxLength={120} onChange={(e) => set({ name: e.target.value || track.name }, 'name')} />
        </ParamRow>
        {track.type === 'ambient' ? (
          <>
            <ParamRow label="Sonido" htmlFor="track-sound">
              <NativeSelect id="track-sound" value={track.assetId} onChange={(e) => set({ assetId: e.target.value })}>
                <option value="">— Elegir —</option>
                {sounds.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </NativeSelect>
            </ParamRow>
            {asset ? (
              <div className="h-10">
                <Waveform peaks={asset.peaks} bars={240} />
              </div>
            ) : null}
            {asset && !asset.loopRelativePath ? (
              <p className="text-[10px] text-warning">Sonido corto (menos de 6 s): se repetirá tal cual, con posible corte.</p>
            ) : null}
          </>
        ) : (
          <>
            <ParamRow label="Relámpagos" htmlFor="track-sync">
              <NativeSelect id="track-sync" value={track.syncWith} onChange={(e) => set({ syncWith: e.target.value })}>
                <option value="">— Elegir capa —</option>
                {lightnings.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </NativeSelect>
            </ParamRow>
            {lightnings.length === 0 ? <p className="text-[10px] text-warning">Añade una capa de Relámpagos para que suenen.</p> : null}
            <div className="flex flex-col gap-1">
              <span className="text-[11px] text-muted">Sonidos de trueno (se alternan)</span>
              {sounds.length === 0 ? <p className="text-[10px] text-subtle">Importa uno o varios truenos.</p> : null}
              {sounds.map((s) => (
                <label key={s.id} className="flex items-center gap-1.5 text-[11px]">
                  <input
                    type="checkbox"
                    checked={track.assetIds.includes(s.id)}
                    onChange={(e) =>
                      set({ assetIds: e.target.checked ? [...track.assetIds, s.id] : track.assetIds.filter((x) => x !== s.id) })
                    }
                  />
                  <span className="truncate">{s.name}</span>
                </label>
              ))}
            </div>
            <ParamRow label="Distancia" hint="0 = encima (instantáneo y seco), 1 = lejos (segundos después y apagado)">
              <NumberSlider value={track.distance} min={0} max={1} step={0.01} onChange={(v) => set({ distance: v }, 'distance')} />
            </ParamRow>
          </>
        )}
        <Button size="sm" onClick={() => void importSounds()}>
          <Music /> Importar sonidos
        </Button>
      </InspectorSection>

      <InspectorSection title="Mezcla">
        <ParamRow label="Volumen">
          <NumberSlider value={track.volumeDb} min={-60} max={12} step={0.5} unit="dB" onChange={(v) => set({ volumeDb: v }, 'vol')} />
        </ParamRow>
        <ParamRow label="Panorama" hint="−1 izquierda, 1 derecha">
          <NumberSlider value={track.pan} min={-1} max={1} step={0.05} onChange={(v) => set({ pan: v }, 'pan')} />
        </ParamRow>
        <ParamRow label="Corte de graves" hint="Filtro paso alto (0 = desactivado): quita retumbe">
          <NumberSlider value={track.highpassHz} min={0} max={2000} step={10} unit="Hz" onChange={(v) => set({ highpassHz: v }, 'hp')} />
        </ParamRow>
        <ParamRow label="Corte de agudos" hint="Filtro paso bajo (0 = desactivado): p. ej. lluvia oída desde dentro de casa ≈ 1500 Hz">
          <NumberSlider value={track.lowpassHz} min={0} max={20000} step={50} unit="Hz" onChange={(v) => set({ lowpassHz: v }, 'lp')} />
        </ParamRow>
        {track.type === 'ambient' ? (
          <>
            <ParamRow label="Variación" hint="Oleaje lento de volumen para que horas de sonido no resulten planas">
              <NumberSlider value={track.variation} min={0} max={1} step={0.01} onChange={(v) => set({ variation: v }, 'var')} />
            </ParamRow>
            <ParamRow label="Desfase" hint="Segundo del sonido por el que empieza (dos pistas con el mismo sonido no coinciden)">
              <NumberSlider value={track.offset} min={0} max={600} step={0.1} unit="s" onChange={(v) => set({ offset: v }, 'offset')} />
            </ParamRow>
          </>
        ) : null}
        <div className="flex gap-3 text-[11px]">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={track.muted} onChange={(e) => set({ muted: e.target.checked })} /> Silenciar
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={track.solo} onChange={(e) => set({ solo: e.target.checked })} /> Solo
          </label>
        </div>
      </InspectorSection>
    </>
  )
}
