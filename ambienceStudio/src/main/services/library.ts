import fs from 'node:fs/promises'
import path from 'node:path'
import {
  DEFAULT_MUSIC_CATEGORIES,
  DEFAULT_SOUND_CATEGORIES,
  LIBRARY_KIND_DIRS,
  LIBRARY_KIND_EXTENSIONS,
  LIBRARY_SCHEMA_VERSION,
  libraryIndexSchema,
} from '@shared/schemas/library'
import type { LibraryIndex, LibraryItem, LibraryItemPatch, LibraryKind, MediaInfo } from '@shared/schemas/library'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { builtinManifestSchema } from '@shared/schemas/library'
import { copyUnique, pathExists, readJson, writeJsonAtomic } from './fsUtils'
import { logger } from './logger'
import { probeMedia } from './media'
import { storeLoopVideo } from './videoLoop'
import { resolveInside, toPortableRelative } from './paths'
import { newId } from './projects'

const INDEX_FILE = 'index.json'

export interface LibraryServiceDeps {
  libraryDir: () => string
  ffprobePath: () => Promise<string>
  /** Videos are baked into seamless loops at import. */
  ffmpegPath: () => Promise<string>
  trash: (absolutePath: string) => Promise<void>
  /** Folder with `builtin.json` and the resources that ship with the app (absent in tests that skip it). */
  builtinDir?: () => string
}

export interface LibraryImportResult {
  imported: LibraryItem[]
  failed: Array<{ file: string; error: string }>
}

/** Expected media type for each library kind (presets/effects are JSON, not media). */
const KIND_MEDIA: Partial<Record<LibraryKind, 'image' | 'video' | 'audio'>> = {
  image: 'image',
  texture: 'image',
  mask: 'image',
  video: 'video',
  sound: 'audio',
  music: 'audio',
}

function defaultIndex(): LibraryIndex {
  return {
    schemaVersion: LIBRARY_SCHEMA_VERSION,
    items: [],
    categories: { sound: [...DEFAULT_SOUND_CATEGORIES], music: [...DEFAULT_MUSIC_CATEGORIES] },
    dismissedBuiltins: [],
  }
}

/** Global reusable resources stored under <dataRoot>/library with a JSON index. */
export class LibraryService {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: LibraryServiceDeps) {}

  async get(): Promise<LibraryIndex> {
    return this.read()
  }

  itemFile(item: LibraryItem): string {
    return resolveInside(this.deps.libraryDir(), item.relativePath)
  }

  /** Baked sound of a video item, if it has one. */
  itemAudioFile(item: LibraryItem): string | undefined {
    return item.media.audioRelativePath ? resolveInside(this.deps.libraryDir(), item.media.audioRelativePath) : undefined
  }

  async getItem(id: string): Promise<LibraryItem> {
    const item = (await this.read()).items.find((i) => i.id === id)
    if (!item) throw new Error('Recurso de biblioteca no encontrado')
    return item
  }

  async import(kind: LibraryKind, files: string[], category = ''): Promise<LibraryImportResult> {
    return this.mutate(async (index) => {
      const ffprobe = await this.deps.ffprobePath()
      const root = this.deps.libraryDir()
      const destDir = path.join(root, LIBRARY_KIND_DIRS[kind])
      const imported: LibraryItem[] = []
      const failed: LibraryImportResult['failed'] = []
      for (const file of files) {
        try {
          const stat = await fs.stat(file)
          if (!stat.isFile()) throw new Error('No es un archivo')
          const ext = path.extname(file).slice(1).toLowerCase()
          if (!LIBRARY_KIND_EXTENSIONS[kind].includes(ext)) {
            throw new Error(`Extensión .${ext} no admitida para este tipo (${LIBRARY_KIND_EXTENSIONS[kind].join(', ')})`)
          }
          let media = await this.inspect(kind, ffprobe, file)
          let dest: string
          if (kind === 'video' && media.fps) {
            const stored = await storeLoopVideo({ ffmpeg: await this.deps.ffmpegPath(), ffprobe }, file, destDir, {
              fps: media.fps,
              hasAlpha: media.hasAlpha,
              hasAudio: !!media.channels,
            })
            dest = stored.file
            if (stored.seamlessLoop) {
              media = {
                ...(await this.inspect(kind, ffprobe, dest)),
                seamlessLoop: true,
                ...(stored.audioFile ? { audioRelativePath: toPortableRelative(root, stored.audioFile) } : {}),
              }
            }
          } else {
            dest = await copyUnique(file, destDir)
          }
          imported.push({
            id: newId(),
            kind,
            name: path.basename(file, path.extname(file)),
            relativePath: toPortableRelative(root, dest),
            originalFileName: path.basename(file),
            sizeBytes: (await fs.stat(dest)).size,
            category,
            tags: [],
            favorite: false,
            synthetic: false,
            media,
            license: { license: '', author: '', source: '', url: '', commercialUse: 'unknown', notes: '' },
            importedAt: new Date().toISOString(),
          })
        } catch (error) {
          failed.push({ file: path.basename(file), error: (error as Error).message })
        }
      }
      index.items.push(...imported)
      if (category) this.ensureCategory(index, kind, category)
      if (imported.length) logger.info('library', `${imported.length} recurso(s) importados como ${kind}`)
      return { result: { imported, failed }, changed: imported.length > 0 }
    })
  }

  async update(id: string, patch: LibraryItemPatch): Promise<LibraryItem> {
    return this.mutate(async (index) => {
      const i = index.items.findIndex((x) => x.id === id)
      const current = index.items[i]
      if (!current) throw new Error('Recurso de biblioteca no encontrado')
      const next: LibraryItem = {
        ...current,
        ...patch,
        tags: patch.tags ? [...new Set(patch.tags.map((t) => t.trim()).filter(Boolean))] : current.tags,
      }
      index.items[i] = next
      if (next.category) this.ensureCategory(index, next.kind, next.category)
      return { result: next, changed: true }
    })
  }

  async delete(id: string): Promise<void> {
    await this.mutate(async (index) => {
      const item = index.items.find((x) => x.id === id)
      if (!item) throw new Error('Recurso de biblioteca no encontrado')
      const file = this.itemFile(item)
      if (await pathExists(file)) await this.deps.trash(file)
      if (item.builtinId && !index.dismissedBuiltins.includes(item.builtinId)) index.dismissedBuiltins.push(item.builtinId)
      const sound = item.media.audioRelativePath ? resolveInside(this.deps.libraryDir(), item.media.audioRelativePath) : null
      if (sound && (await pathExists(sound))) await this.deps.trash(sound)
      index.items = index.items.filter((x) => x.id !== id)
      return { result: undefined, changed: true }
    })
  }

  /**
   * Adds the resources that ship with the app (fires…) to the user's library on start. Idempotent: an item
   * already there (same builtinId, or the same file by SHA-256 — e.g. the one it was made from) is only
   * tagged, and resources the user deleted stay deleted. Files are copied, never overwritten.
   */
  async seedBuiltins(): Promise<number> {
    const dir = this.deps.builtinDir?.()
    const manifestFile = dir ? path.join(dir, 'builtin.json') : null
    if (!dir || !manifestFile || !(await pathExists(manifestFile))) return 0
    const manifest = builtinManifestSchema.parse(await readJson(manifestFile))
    return this.mutate(async (index) => {
      const root = this.deps.libraryDir()
      let changed = false
      let added = 0
      const hashes = new Map<string, string>() // sha256 → existing item id
      for (const entry of manifest.items) {
        if (index.dismissedBuiltins.includes(entry.builtinId) || index.items.some((i) => i.builtinId === entry.builtinId)) continue
        if (!hashes.size) {
          for (const it of index.items) {
            const f = this.itemFile(it)
            if (await pathExists(f)) hashes.set(await sha256(f), it.id)
          }
        }
        const existing = index.items.find((i) => i.id === hashes.get(entry.sha256))
        if (existing) {
          existing.builtinId = entry.builtinId
          changed = true
          continue
        }
        const src = resolveInside(dir, entry.relativePath)
        const destDir = path.join(root, LIBRARY_KIND_DIRS[entry.kind])
        const dest = await copyUnique(src, destDir)
        const sound = entry.media.audioRelativePath ? await copyUnique(resolveInside(dir, entry.media.audioRelativePath), destDir) : undefined
        index.items.push({
          id: newId(),
          kind: entry.kind,
          name: entry.name,
          relativePath: toPortableRelative(root, dest),
          originalFileName: path.basename(src),
          sizeBytes: (await fs.stat(dest)).size,
          category: entry.category,
          tags: entry.tags,
          favorite: false,
          synthetic: false,
          media: { ...entry.media, ...(sound ? { audioRelativePath: toPortableRelative(root, sound) } : {}) },
          license: entry.license,
          importedAt: new Date().toISOString(),
          builtinId: entry.builtinId,
        })
        if (entry.category) this.ensureCategory(index, entry.kind, entry.category)
        changed = true
        added++
      }
      if (added) logger.info('library', `${added} recurso(s) incluidos con la app añadidos a la biblioteca`)
      return { result: added, changed }
    })
  }

  async addCategory(kind: LibraryKind, name: string): Promise<LibraryIndex> {
    return this.mutate(async (index) => {
      this.ensureCategory(index, kind, name.trim())
      return { result: index, changed: true }
    })
  }

  /** Removes a category; items in it become uncategorised (they are not deleted). */
  async removeCategory(kind: LibraryKind, name: string): Promise<LibraryIndex> {
    return this.mutate(async (index) => {
      index.categories[kind] = (index.categories[kind] ?? []).filter((c) => c !== name)
      index.items = index.items.map((it) => (it.kind === kind && it.category === name ? { ...it, category: '' } : it))
      return { result: index, changed: true }
    })
  }

  /** Copies a license document into library/licenses and links it to the item. */
  async attachLicenseFile(id: string, file: string): Promise<LibraryItem> {
    return this.mutate(async (index) => {
      const i = index.items.findIndex((x) => x.id === id)
      const current = index.items[i]
      if (!current) throw new Error('Recurso de biblioteca no encontrado')
      const root = this.deps.libraryDir()
      const dest = await copyUnique(file, path.join(root, 'licenses'), `${current.name}-${path.basename(file)}`)
      const next = { ...current, license: { ...current.license, licenseFile: toPortableRelative(root, dest) } }
      index.items[i] = next
      return { result: next, changed: true }
    })
  }

  private async inspect(kind: LibraryKind, ffprobe: string, file: string): Promise<MediaInfo> {
    const expected = KIND_MEDIA[kind]
    if (!expected) {
      // Presets/effects: must be valid JSON.
      JSON.parse(await fs.readFile(file, 'utf8'))
      return {}
    }
    const probe = await probeMedia(ffprobe, file)
    if (probe.kind !== expected) throw new Error(`Se esperaba ${expected} y el archivo es ${probe.kind}`)
    if (kind === 'mask' && probe.codec !== 'png') throw new Error('Las máscaras deben ser PNG')
    const { kind: _k, ...media } = probe
    return media
  }

  private ensureCategory(index: LibraryIndex, kind: LibraryKind, name: string): void {
    if (!name) return
    const list = index.categories[kind] ?? []
    if (!list.includes(name)) index.categories[kind] = [...list, name]
  }

  private async read(): Promise<LibraryIndex> {
    const file = path.join(this.deps.libraryDir(), INDEX_FILE)
    if (!(await pathExists(file))) return defaultIndex()
    return libraryIndexSchema.parse(await readJson(file))
  }

  /** Serialised read-modify-write of the index. */
  private mutate<T>(fn: (index: LibraryIndex) => Promise<{ result: T; changed: boolean }>): Promise<T> {
    const run = this.queue.then(async () => {
      const index = await this.read()
      const { result, changed } = await fn(index)
      if (changed) await writeJsonAtomic(path.join(this.deps.libraryDir(), INDEX_FILE), libraryIndexSchema.parse(index))
      return result
    })
    this.queue = run.catch(() => undefined)
    return run
  }
}

function sha256(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256')
    createReadStream(file)
      .on('data', (c) => h.update(c))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')))
  })
}
