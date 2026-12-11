import { Eraser, PenLine, SquareDashed, Trash2 } from 'lucide-react'
import type { Mask } from '@shared/schemas/layers'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useEditorStore } from '@/stores/editorStore'
import { useProjectStore } from '@/stores/projectStore'
import { InspectorSection } from './InspectorParts'
import { NumberSlider, ParamRow } from './ParamControls'

export function MaskInspector({ mask }: { mask: Mask }) {
  const project = useProjectStore((s) => s.project)
  const editScene = useProjectStore((s) => s.editScene)
  const { editingMaskId, editMask, select } = useEditorStore()
  if (!project) return null
  const update = (fn: (m: Mask) => Mask, coalesce?: string) =>
    editScene((s) => ({ masks: s.masks.map((m) => (m.id === mask.id ? fn(m) : m)) }), coalesce)
  const users = project.layers.filter((l) => l.maskId === mask.id)
  const editing = editingMaskId === mask.id

  return (
    <>
      <InspectorSection title="Máscara">
        <ParamRow label="Nombre" htmlFor="mask-name">
          <Input id="mask-name" value={mask.name} maxLength={120} onChange={(e) => update((m) => ({ ...m, name: e.target.value || m.name }), `${mask.id}:name`)} />
        </ParamRow>
        <ParamRow label="Suavizado" htmlFor="mask-feather">
          <NumberSlider id="mask-feather" value={mask.feather} min={0} max={0.1} step={0.001} onChange={(v) => update((m) => ({ ...m, feather: v }), `${mask.id}:feather`)} />
        </ParamRow>
        <ParamRow label="Invertir" htmlFor="mask-invert">
          <input id="mask-invert" type="checkbox" checked={mask.invert} onChange={(e) => update((m) => ({ ...m, invert: e.target.checked }))} />
        </ParamRow>
        <p className="text-[10px] text-subtle">
          {mask.shapes.length} forma(s){mask.rasterRelativePath ? ' + PNG importado' : ''}. Coordenadas relativas: se conserva al cambiar la
          resolución. Usada por: {users.length ? users.map((l) => l.name).join(', ') : 'ninguna capa'}.
        </p>
        <div className="flex flex-wrap gap-1">
          <Button size="sm" variant={editing ? 'primary' : 'secondary'} onClick={() => editMask(editing ? null : mask.id)}>
            {editing ? <PenLine /> : <SquareDashed />} {editing ? 'Terminar edición' : 'Editar en el visor'}
          </Button>
          <Button size="sm" variant="ghost" disabled={mask.shapes.length === 0} onClick={() => update((m) => ({ ...m, shapes: m.shapes.slice(0, -1) }))}>
            <Eraser /> Quitar última forma
          </Button>
          <Button size="sm" variant="ghost" disabled={mask.shapes.length === 0} onClick={() => update((m) => ({ ...m, shapes: [] }))}>
            Vaciar
          </Button>
        </div>
      </InspectorSection>
      <div className="p-3">
        <Button
          size="sm"
          variant="ghost"
          className="text-danger"
          onClick={() => {
            editScene((s) => ({
              masks: s.masks.filter((m) => m.id !== mask.id),
              layers: s.layers.map((l) => (l.maskId === mask.id ? { ...l, maskId: undefined } : l)),
            }))
            if (editing) editMask(null)
            select(null)
          }}
        >
          <Trash2 /> Eliminar máscara
        </Button>
      </div>
    </>
  )
}
