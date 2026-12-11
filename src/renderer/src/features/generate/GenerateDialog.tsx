import { Sparkles, TriangleAlert } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import type { ImageProviderInfo } from '@shared/ipc'
import {
  buildScenePrompt,
  FIREPLACE_LABELS,
  REALISM_LABELS,
  SCENE_PRESETS,
  scenePromptParamsSchema,
  STYLE_OPTIONS,
  TIME_OF_DAY_OPTIONS,
  WEATHER_OPTIONS,
} from '@shared/prompts'
import type { ScenePromptParams } from '@shared/prompts'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Input, Label, NativeSelect, Textarea } from '@/components/ui/input'
import { Spinner } from '@/components/ui/misc'
import { call, errorMessage } from '@/lib/api'

export interface GenerateSeed {
  params?: ScenePromptParams
  prompt?: string
}

const EMPTY = scenePromptParamsSchema.parse({})

function Field({
  label,
  id,
  value,
  onChange,
  options,
  placeholder,
}: {
  label: string
  id: keyof ScenePromptParams
  value: string
  onChange: (v: string) => void
  options?: string[]
  placeholder?: string
}) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={`gen-${id}`}>{label}</Label>
      <Input
        id={`gen-${id}`}
        value={value}
        placeholder={placeholder}
        list={options ? `gen-${id}-list` : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {options ? (
        <datalist id={`gen-${id}-list`}>
          {options.map((o) => (
            <option key={o} value={o} />
          ))}
        </datalist>
      ) : null}
    </div>
  )
}

export function GenerateDialog({
  open,
  onOpenChange,
  projectId,
  seed,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: string
  seed?: GenerateSeed
}) {
  const [params, setParams] = useState<ScenePromptParams>(EMPTY)
  const [presetId, setPresetId] = useState('')
  const [manualPrompt, setManualPrompt] = useState<string | null>(null)
  const [variants, setVariants] = useState(1)
  const [providers, setProviders] = useState<ImageProviderInfo[] | null>(null)
  const [providerId, setProviderId] = useState('codex')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setBusy(false)
    setVariants(1)
    if (seed?.params) {
      setParams(seed.params)
      setPresetId('')
      setManualPrompt(seed.prompt && seed.prompt !== buildScenePrompt(seed.params) ? seed.prompt : null)
    } else if (seed?.prompt) {
      setParams(EMPTY)
      setManualPrompt(seed.prompt)
    } else {
      setManualPrompt(null)
    }
    setProviders(null)
    call('imageGen:providers')
      .then((list) => {
        setProviders(list)
        const firstAvailable = list.find((p) => p.available) ?? list[0]
        if (firstAvailable) setProviderId(firstAvailable.id)
      })
      .catch((e) => toast.error(errorMessage(e)))
  }, [open, seed])

  const generated = useMemo(() => buildScenePrompt(params), [params])
  const prompt = manualPrompt ?? generated
  const provider = providers?.find((p) => p.id === providerId)
  const set = (key: keyof ScenePromptParams) => (v: string) => {
    setParams((p) => ({ ...p, [key]: v }))
  }

  const applyPreset = (id: string) => {
    setPresetId(id)
    const preset = SCENE_PRESETS.find((p) => p.id === id)
    if (preset) {
      setParams(preset.params)
      setManualPrompt(null)
    }
  }

  const start = async () => {
    setBusy(true)
    try {
      await call('imageGen:start', {
        projectId,
        providerId,
        prompt,
        variants,
        ...(manualPrompt === null ? { params } : {}),
      })
      toast.success('Generación iniciada. Puedes seguir trabajando; el progreso aparece en Trabajos.')
      onOpenChange(false)
    } catch (e) {
      toast.error(errorMessage(e))
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Generar escenario"
        description="Imagen fotorrealista 16:9 con cámara fija. El escalado a 4K se hace después manualmente."
        className="w-[880px]"
      >
        <div className="grid grid-cols-[1fr_340px] gap-4">
          <div className="flex flex-col gap-2.5">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="flex flex-col gap-1">
                <Label htmlFor="gen-preset">Preset</Label>
                <NativeSelect id="gen-preset" value={presetId} onChange={(e) => applyPreset(e.target.value)}>
                  <option value="">— Personalizado —</option>
                  {SCENE_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="gen-realism">Nivel de realismo</Label>
                <NativeSelect
                  id="gen-realism"
                  value={params.realism}
                  onChange={(e) => setParams((p) => ({ ...p, realism: e.target.value as ScenePromptParams['realism'] }))}
                >
                  {Object.entries(REALISM_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            </div>
            <Field label="Temática" id="theme" value={params.theme} onChange={set('theme')} placeholder="cozy wooden cabin interior…" />
            <div className="grid grid-cols-2 gap-2.5">
              <Field label="Estilo visual" id="style" value={params.style} onChange={set('style')} options={STYLE_OPTIONS} />
              <Field label="Ubicación" id="location" value={params.location} onChange={set('location')} />
              <Field label="Hora del día" id="timeOfDay" value={params.timeOfDay} onChange={set('timeOfDay')} options={TIME_OF_DAY_OPTIONS} />
              <Field label="Clima" id="weather" value={params.weather} onChange={set('weather')} options={WEATHER_OPTIONS} />
            </div>
            <Field label="Iluminación" id="lighting" value={params.lighting} onChange={set('lighting')} />
            <Field label="Objetos" id="objects" value={params.objects} onChange={set('objects')} />
            <Field label="Composición" id="composition" value={params.composition} onChange={set('composition')} />
            <div className="grid grid-cols-2 items-end gap-2.5">
              <div className="flex flex-col gap-1">
                <Label htmlFor="gen-fireplace">Chimenea</Label>
                <NativeSelect
                  id="gen-fireplace"
                  value={params.fireplace}
                  onChange={(e) => setParams((p) => ({ ...p, fireplace: e.target.value as ScenePromptParams['fireplace'] }))}
                >
                  {Object.entries(FIREPLACE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <label className="flex h-7 items-center gap-1.5 text-[11px] text-muted" title="Así puedes añadir el vapor como efecto sin que se vea doble">
                <input type="checkbox" checked={params.noBakedSteam} onChange={(e) => setParams((p) => ({ ...p, noBakedSteam: e.target.checked }))} />
                Sin vapor ni humo pintados
              </label>
              <label
                className="col-span-2 flex h-7 items-center gap-1.5 text-[11px] text-muted"
                title="Las velas salen con su luz pero sin llama ni mecha, para poner encima los clips de llama de la Biblioteca"
              >
                <input
                  type="checkbox"
                  checked={params.candlesReadyForFlames}
                  onChange={(e) => setParams((p) => ({ ...p, candlesReadyForFlames: e.target.checked }))}
                />
                Velas con luz pero sin llama ni mecha (para llama animada)
              </label>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="gen-custom">Prompt personalizado (se añade al final)</Label>
              <Textarea id="gen-custom" rows={2} value={params.custom} onChange={(e) => set('custom')(e.target.value)} />
            </div>
            <p className="text-[10px] text-subtle">Los prompts en inglés suelen dar mejores resultados con el generador.</p>
          </div>

          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="gen-prompt">Prompt final</Label>
              {manualPrompt !== null ? (
                <button className="text-[10px] text-accent hover:underline" onClick={() => setManualPrompt(null)}>
                  Restablecer desde los campos
                </button>
              ) : (
                <span className="text-[10px] text-subtle">Editable</span>
              )}
            </div>
            <Textarea
              id="gen-prompt"
              className="min-h-0 flex-1 font-mono text-[11px] leading-relaxed"
              value={prompt}
              onChange={(e) => setManualPrompt(e.target.value)}
            />
            <div className="grid grid-cols-2 gap-2.5">
              <div className="flex flex-col gap-1">
                <Label htmlFor="gen-provider">Proveedor</Label>
                <NativeSelect id="gen-provider" value={providerId} onChange={(e) => setProviderId(e.target.value)}>
                  {(providers ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="gen-variants">Variantes</Label>
                <NativeSelect id="gen-variants" value={variants} onChange={(e) => setVariants(Number(e.target.value))}>
                  {[1, 2, 3, 4].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            </div>
            {providers === null ? (
              <div className="flex items-center gap-2 text-[11px] text-muted">
                <Spinner className="size-3" /> Comprobando proveedor…
              </div>
            ) : provider && !provider.available ? (
              <div className="flex gap-2 rounded-md border border-warning/30 bg-warning/10 p-2 text-[11px] text-warning">
                <TriangleAlert className="size-3.5 shrink-0" />
                <span>
                  {provider.reason ?? 'Proveedor no disponible'}. Puedes seguir importando imágenes manualmente.
                </span>
              </div>
            ) : (
              <p className="text-[10px] text-subtle">
                Usa tu sesión de Codex CLI (consume la cuota de tu suscripción). Cada imagen tarda 1–2 minutos.
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button onClick={() => onOpenChange(false)}>Cancelar</Button>
              <Button
                variant="primary"
                disabled={busy || !provider?.available || prompt.trim().length < 10}
                onClick={() => void start()}
              >
                <Sparkles /> {busy ? 'Iniciando…' : 'Generar'}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
