import { ExternalLink, FileText, FolderSearch, Paperclip, Star } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { COMMERCIAL_USE_LABELS, LIBRARY_KIND_LABELS } from '@shared/schemas/library'
import type { CommercialUse, LibraryItem, LicenseInfo } from '@shared/schemas/library'
import { Button } from '@/components/ui/button'
import { Input, Label, NativeSelect, Textarea } from '@/components/ui/input'
import { Badge } from '@/components/ui/misc'
import { call, errorMessage } from '@/lib/api'
import { formatBytes, formatDate, formatDuration } from '@/lib/utils'
import { useLibraryStore } from '@/stores/libraryStore'
import { InspectorRow, InspectorSection } from '@/features/editor/InspectorParts'

interface Draft {
  name: string
  category: string
  tags: string
  license: LicenseInfo
}

const toDraft = (item: LibraryItem): Draft => ({
  name: item.name,
  category: item.category,
  tags: item.tags.join(', '),
  license: item.license,
})

/** Metadata editor for a library item: organisation and licensing. */
export function LibraryInspector({ item }: { item: LibraryItem }) {
  const index = useLibraryStore((s) => s.index)
  const update = useLibraryStore((s) => s.update)
  const replaceItem = useLibraryStore((s) => s.replaceItem)
  const [draft, setDraft] = useState<Draft>(toDraft(item))
  useEffect(() => setDraft(toDraft(item)), [item])

  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(item))
  const categories = index?.categories[item.kind] ?? []
  const setLicense = <K extends keyof LicenseInfo>(key: K, value: LicenseInfo[K]) =>
    setDraft((d) => ({ ...d, license: { ...d.license, [key]: value } }))

  const save = async () => {
    try {
      await update(item.id, {
        name: draft.name.trim() || item.name,
        category: draft.category,
        tags: draft.tags.split(',').map((t) => t.trim()).filter(Boolean),
        license: draft.license,
      })
      toast.success('Metadatos guardados')
    } catch (e) {
      toast.error(errorMessage(e))
    }
  }

  const m = item.media
  return (
    <>
      <InspectorSection title={`Biblioteca · ${LIBRARY_KIND_LABELS[item.kind]}`}>
        <InspectorRow label="Nombre" htmlFor="lib-name">
          <Input id="lib-name" value={draft.name} maxLength={200} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        </InspectorRow>
        <InspectorRow label="Categoría" htmlFor="lib-category">
          <NativeSelect id="lib-category" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })}>
            <option value="">Sin categoría</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </NativeSelect>
        </InspectorRow>
        <InspectorRow label="Etiquetas" htmlFor="lib-tags">
          <Input id="lib-tags" placeholder="lluvia, suave, noche" value={draft.tags} onChange={(e) => setDraft({ ...draft, tags: e.target.value })} />
        </InspectorRow>
        <InspectorRow label="Favorito">
          <Button
            size="sm"
            variant={item.favorite ? 'primary' : 'secondary'}
            onClick={() => void update(item.id, { favorite: !item.favorite }).catch((e) => toast.error(errorMessage(e)))}
          >
            <Star /> {item.favorite ? 'Favorito' : 'Marcar'}
          </Button>
        </InspectorRow>
      </InspectorSection>

      <InspectorSection title="Licencia y procedencia">
        <InspectorRow label="Licencia" htmlFor="lib-license">
          <Input id="lib-license" placeholder="CC BY 4.0, CC0, propia…" value={draft.license.license} onChange={(e) => setLicense('license', e.target.value)} />
        </InspectorRow>
        <InspectorRow label="Autor" htmlFor="lib-author">
          <Input id="lib-author" value={draft.license.author} onChange={(e) => setLicense('author', e.target.value)} />
        </InspectorRow>
        <InspectorRow label="Procedencia" htmlFor="lib-source">
          <Input id="lib-source" placeholder="Freesound, grabación propia…" value={draft.license.source} onChange={(e) => setLicense('source', e.target.value)} />
        </InspectorRow>
        <InspectorRow label="URL original" htmlFor="lib-url">
          <div className="flex gap-1">
            <Input id="lib-url" value={draft.license.url} onChange={(e) => setLicense('url', e.target.value)} />
            {/^https?:\/\//.test(item.license.url) ? (
              <Button size="icon" aria-label="Abrir URL" onClick={() => window.open(item.license.url, '_blank')}>
                <ExternalLink />
              </Button>
            ) : null}
          </div>
        </InspectorRow>
        <InspectorRow label="Uso comercial" htmlFor="lib-commercial">
          <NativeSelect
            id="lib-commercial"
            value={draft.license.commercialUse}
            onChange={(e) => setLicense('commercialUse', e.target.value as CommercialUse)}
          >
            {Object.entries(COMMERCIAL_USE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </NativeSelect>
        </InspectorRow>
        <div className="flex flex-col gap-1">
          <Label htmlFor="lib-notes">Notas</Label>
          <Textarea id="lib-notes" rows={2} value={draft.license.notes} onChange={(e) => setLicense('notes', e.target.value)} />
        </div>
        <div className="flex flex-wrap gap-1">
          <Button
            size="sm"
            onClick={async () => {
              try {
                const updated = await call('library:attachLicense', { id: item.id })
                if (updated) {
                  replaceItem(updated)
                  toast.success('Archivo de licencia adjuntado')
                }
              } catch (e) {
                toast.error(errorMessage(e))
              }
            }}
          >
            <Paperclip /> {item.license.licenseFile ? 'Reemplazar archivo' : 'Adjuntar archivo'}
          </Button>
          {item.license.licenseFile ? (
            <Button size="sm" variant="ghost" onClick={() => void call('library:openLicense', { id: item.id }).catch((e) => toast.error(errorMessage(e)))}>
              <FileText /> Ver licencia
            </Button>
          ) : null}
        </div>
        <div className="flex justify-end gap-1">
          <Button size="sm" disabled={!dirty} onClick={() => setDraft(toDraft(item))}>
            Descartar
          </Button>
          <Button size="sm" variant="primary" disabled={!dirty} onClick={() => void save()}>
            Guardar
          </Button>
        </div>
      </InspectorSection>

      <InspectorSection title="Archivo">
        <InspectorRow label="Original">
          <span className="truncate text-[11px]" title={item.originalFileName}>
            {item.originalFileName}
          </span>
        </InspectorRow>
        {m.width && m.height ? (
          <InspectorRow label="Resolución">
            <span className="font-mono text-[11px]">
              {m.width}×{m.height}
              {m.fps ? ` · ${m.fps} fps` : ''}
            </span>
          </InspectorRow>
        ) : null}
        {m.durationSec !== undefined ? (
          <InspectorRow label="Duración">
            <span className="font-mono text-[11px]">{formatDuration(m.durationSec)}</span>
          </InspectorRow>
        ) : null}
        {m.sampleRate ? (
          <InspectorRow label="Audio">
            <span className="text-[11px]">
              {m.sampleRate} Hz · {m.channels ?? '?'} canal(es) · {m.codec}
            </span>
          </InspectorRow>
        ) : null}
        <InspectorRow label="Tamaño">
          <span className="text-[11px]">{formatBytes(item.sizeBytes)}</span>
        </InspectorRow>
        <InspectorRow label="Importado">
          <span className="text-[11px]">{formatDate(item.importedAt)}</span>
        </InspectorRow>
        {item.synthetic ? (
          <p>
            <Badge tone="accent">Sonido sintético (generado proceduralmente)</Badge>
          </p>
        ) : null}
        <Button size="sm" variant="ghost" className="self-start" onClick={() => void call('library:reveal', { id: item.id })}>
          <FolderSearch /> Mostrar en Finder
        </Button>
      </InspectorSection>
    </>
  )
}
