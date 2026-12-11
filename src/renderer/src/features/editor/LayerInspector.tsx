import { Copy, Trash2 } from 'lucide-react'
import { duplicateLayer } from '@shared/engine/layers'
import { LAYER_TYPES } from '@shared/engine/registry'
import { BLEND_MODE_LABELS, blendModeSchema } from '@shared/schemas/layers'
import type { BlendMode, Layer, Transform } from '@shared/schemas/layers'
import { Button } from '@/components/ui/button'
import { Input, NativeSelect } from '@/components/ui/input'
import { useEditorStore } from '@/stores/editorStore'
import { useProjectStore } from '@/stores/projectStore'
import { FireLightStatus } from './fireLight'
import { InspectorSection } from './InspectorParts'
import { NumberSlider, ParamControl, ParamRow } from './ParamControls'

export function LayerInspector({ layer }: { layer: Layer }) {
  const project = useProjectStore((s) => s.project)
  const editScene = useProjectStore((s) => s.editScene)
  const select = useEditorStore((s) => s.select)
  if (!project) return null
  const def = LAYER_TYPES[layer.type]
  const locked = layer.locked
  const videoAsset = layer.type === 'video' ? project.assets.find((a) => a.id === layer.params.assetId) : undefined
  const autoKeyed = videoAsset?.kind === 'video' && videoAsset.background === 'black' && !!videoAsset.solidMatteRelativePath

  const update = (fn: (l: Layer) => Layer, coalesce?: string) =>
    editScene((s) => ({ layers: s.layers.map((l) => (l.id === layer.id ? fn(l) : l)) }), coalesce)
  const setTransform = (key: keyof Transform, v: number) =>
    update((l) => ({ ...l, transform: { ...l.transform, [key]: v } }), `${layer.id}:t:${key}`)

  return (
    <fieldset disabled={locked} className="contents">
      <InspectorSection title={`Capa · ${def.label}`}>
        <p className="text-[10px] leading-snug text-subtle">{def.description}</p>
        {locked ? <p className="text-[10px] text-warning">Capa bloqueada: desbloquéala para editarla.</p> : null}
        <ParamRow label="Nombre" htmlFor="layer-name">
          <Input id="layer-name" value={layer.name} maxLength={120} onChange={(e) => update((l) => ({ ...l, name: e.target.value || l.name }), `${layer.id}:name`)} />
        </ParamRow>
        <ParamRow label="Opacidad" htmlFor="layer-opacity">
          <NumberSlider id="layer-opacity" value={layer.opacity} min={0} max={1} step={0.01} onChange={(v) => update((l) => ({ ...l, opacity: v }), `${layer.id}:opacity`)} />
        </ParamRow>
        {autoKeyed ? (
          <p className="text-[10px] leading-snug text-subtle">
            Fondo negro detectado: se compone solo sobre cualquier fondo (troncos opacos, llamas que iluminan). La mezcla no se aplica.
          </p>
        ) : (
          <ParamRow label="Mezcla" htmlFor="layer-blend">
            <NativeSelect id="layer-blend" value={layer.blendMode} onChange={(e) => update((l) => ({ ...l, blendMode: e.target.value as BlendMode }))}>
              {blendModeSchema.options.map((m) => (
                <option key={m} value={m}>
                  {BLEND_MODE_LABELS[m]}
                </option>
              ))}
            </NativeSelect>
          </ParamRow>
        )}
        <ParamRow label="Máscara" htmlFor="layer-mask">
          <div className="flex items-center gap-1.5">
            <NativeSelect
              id="layer-mask"
              value={layer.maskId ?? ''}
              onChange={(e) => update((l) => ({ ...l, maskId: e.target.value || undefined }))}
            >
              <option value="">Sin máscara</option>
              {project.masks.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </NativeSelect>
            <label className="flex items-center gap-1 text-[10px] text-muted" title="Invertir máscara solo para esta capa">
              <input type="checkbox" checked={layer.maskInvert} disabled={!layer.maskId} onChange={(e) => update((l) => ({ ...l, maskInvert: e.target.checked }))} />
              Inv.
            </label>
          </div>
        </ParamRow>
        <ParamRow label="Semilla" htmlFor="layer-seed">
          <Input
            id="layer-seed"
            type="number"
            className="font-mono"
            value={layer.seed}
            onChange={(e) => {
              const n = Number(e.target.value)
              if (Number.isInteger(n) && n >= 0 && n <= 0xffffffff) update((l) => ({ ...l, seed: n }), `${layer.id}:seed`)
            }}
          />
        </ParamRow>
      </InspectorSection>

      {def.positioned ? (
        <InspectorSection title="Transformación">
          {(
            [
              ['x', 'Posición X', -0.5, 1.5, 0.001],
              ['y', 'Posición Y', -0.5, 1.5, 0.001],
              ['width', 'Ancho', 0.01, 2, 0.001],
              ['height', 'Alto', 0.01, 2, 0.001],
              ['rotation', 'Rotación', -180, 180, 0.5],
            ] as const
          ).map(([key, label, min, max, step]) => (
            <ParamRow key={key} label={label}>
              <NumberSlider value={layer.transform[key]} min={min} max={max} step={step} unit={key === 'rotation' ? '°' : undefined} onChange={(v) => setTransform(key, v)} />
            </ParamRow>
          ))}
          <p className="text-[10px] text-subtle">Valores relativos al encuadre (1 = ancho/alto completo). También puedes arrastrar en el visor.</p>
        </InspectorSection>
      ) : null}

      <InspectorSection title="Parámetros">
        {layer.type === 'fireLight' ? <FireLightStatus project={project} layer={layer} /> : null}
        {def.params.filter((p) => !p.key.startsWith('sound') || (videoAsset?.kind === 'video' && !!videoAsset.audioRelativePath)).map((p) => (
          <ParamRow key={p.key} label={p.label} hint={p.hint} htmlFor={`param-${layer.id}-${p.key}`}>
            <ParamControl
              def={p}
              value={layer.params[p.key]}
              layer={layer}
              project={project}
              onChange={(v) => update((l) => ({ ...l, params: { ...l.params, [p.key]: v } }), `${layer.id}:p:${p.key}`)}
            />
          </ParamRow>
        ))}
      </InspectorSection>

      <div className="flex gap-1 p-3">
        <Button
          size="sm"
          onClick={() =>
            editScene((s) => {
              const i = s.layers.findIndex((l) => l.id === layer.id)
              const copy = duplicateLayer(layer, s.layers)
              const layers = [...s.layers]
              layers.splice(i + 1, 0, copy)
              select({ type: 'layer', id: copy.id })
              return { layers }
            })
          }
        >
          <Copy /> Duplicar
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="text-danger"
          onClick={() => {
            editScene((s) => ({ layers: s.layers.filter((l) => l.id !== layer.id) }))
            select(null)
          }}
        >
          <Trash2 /> Eliminar
        </Button>
      </div>
    </fieldset>
  )
}
