import { randomInt, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { projectMediaUrl } from '@shared/ipc'
import type { ImportImagesResult } from '@shared/ipc'
import { DEFAULT_EXPORT_SETTINGS, PROJECT_SCHEMA_VERSION, projectSchema } from '@shared/schemas/project'
import type { GenerationInfo, ImageAsset, Project, ProjectPatch, ProjectSummary } from '@shared/schemas/project'
import { copyUnique, pathExists, readJson, uniquePath, writeJsonAtomic } from './fsUtils'
import { logger } from './logger'
import { conformTo4k, createThumbnail, hasImageExtension, probeImage, UHD } from './media'
import type { FitMode } from './media'
import { PROJECT_SUBDIRS, resolveInside, toPortableRelative } from './paths'
import { migrateProject } from './projectMigrations'

export const PROJECT_FILE = 'project.json'
const THUMBNAIL_FILE = 'thumbnails/cover.jpg'

export interface ProjectServiceDeps {
  projectsDir: () => string
  ffmpegPath: () => Promise<string>
  ffprobePath: () => Promise<string>
  /** Moves a folder to the OS trash (Electron shell.trashItem in production). */
  trash: (absolutePath: string) => Promise<void>
}

export type UpscaleMode = 'exact' | FitMode

export interface ImageIngestEntry {
  file: string
  source: ImageAsset['source']
  /** Destination file name (sanitised, made unique). Defaults to the source name. */
  fileName?: string
  displayName?: string
  generation?: GenerationInfo
  libraryItemId?: string
}

function isUhdOrLarger(size: { width: number; height: number }): boolean {
  return size.width >= UHD.width && size.height >= UHD.height
}

export function newId(): string {
  return randomUUID()
}

export class ProjectService {
  /** Serialises read-modify-write per project so autosave and imports never clobber each other. */
  private locks = new Map<string, Promise<unknown>>()

  constructor(private readonly deps: ProjectServiceDeps) {}

  projectDir(id: string): string {
    return resolveInside(this.deps.projectsDir(), id)
  }

  async list(): Promise<ProjectSummary[]> {
    const root = this.deps.projectsDir()
    await fs.mkdir(root, { recursive: true })
    const entries = await fs.readdir(root, { withFileTypes: true })
    const summaries: ProjectSummary[] = []
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      try {
        summaries.push(this.toSummary(await this.read(entry.name)))
      } catch (error) {
        logger.warn('projects', `Proyecto ignorado (${entry.name})`, (error as Error).message)
      }
    }
    return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  async create(input: { name: string; durationSec: number }): Promise<Project> {
    const now = new Date().toISOString()
    const project: Project = {
      schemaVersion: PROJECT_SCHEMA_VERSION,
      id: newId(),
      name: input.name.trim(),
      createdAt: now,
      updatedAt: now,
      durationSec: input.durationSec,
      resolution: { width: 3840, height: 2160 },
      fps: 30,
      seed: randomInt(0, 2 ** 31),
      assets: [],
      layers: [],
      audioTracks: [],
      exportSettings: { ...DEFAULT_EXPORT_SETTINGS },
      exportStatus: 'never',
    }
    const dir = this.projectDir(project.id)
    for (const sub of PROJECT_SUBDIRS) await fs.mkdir(path.join(dir, sub), { recursive: true })
    await this.write(project)
    logger.info('projects', `Proyecto creado: ${project.name} (${project.id})`)
    return project
  }

  async get(id: string): Promise<Project> {
    return this.read(id)
  }

  async update(id: string, patch: ProjectPatch): Promise<Project> {
    return this.withLock(id, async () => {
      const current = await this.read(id)
      const { backgroundAssetId, ...rest } = patch
      const next: Project = { ...current, ...rest }
      if (backgroundAssetId !== undefined) {
        if (backgroundAssetId !== null && !current.assets.some((a) => a.id === backgroundAssetId)) {
          throw new Error('La imagen de fondo no pertenece al proyecto')
        }
        next.backgroundAssetId = backgroundAssetId ?? undefined
      }
      const saved = await this.write(next)
      if (backgroundAssetId !== undefined && backgroundAssetId !== current.backgroundAssetId) {
        return this.refreshThumbnail(saved)
      }
      return saved
    })
  }

  async rename(id: string, name: string): Promise<ProjectSummary> {
    return this.toSummary(await this.update(id, { name }))
  }

  async duplicate(id: string): Promise<ProjectSummary> {
    const source = await this.read(id)
    const copyId = newId()
    const srcDir = this.projectDir(id)
    const dstDir = this.projectDir(copyId)
    // Renders are large derived files; the copy starts without them.
    await fs.cp(srcDir, dstDir, {
      recursive: true,
      errorOnExist: true,
      force: false,
      filter: (src) => path.relative(srcDir, src).split(path.sep)[0] !== 'renders',
    })
    await fs.mkdir(path.join(dstDir, 'renders'), { recursive: true })
    const now = new Date().toISOString()
    const copy: Project = {
      ...source,
      id: copyId,
      name: `${source.name} (copia)`.slice(0, 120),
      createdAt: now,
      exportStatus: 'never',
      lastExport: undefined,
    }
    return this.toSummary(await this.write(copy))
  }

  async delete(id: string): Promise<void> {
    const dir = this.projectDir(id)
    if (!(await pathExists(path.join(dir, PROJECT_FILE)))) throw new Error('El proyecto no existe')
    await this.deps.trash(dir)
    logger.info('projects', `Proyecto enviado a la papelera: ${id}`)
  }

  async importImages(id: string, files: string[]): Promise<ImportImagesResult> {
    return this.addImages(
      id,
      files.map((file) => ({ file, source: 'import' as const })),
    )
  }

  /**
   * Validates and copies images into images/original (never overwriting), records them as assets and,
   * if the project has no background yet, uses the first one. Generated images also get a sidecar
   * `<file>.meta.json` with their prompt so the metadata survives outside project.json.
   */
  async addImages(id: string, entries: ImageIngestEntry[]): Promise<ImportImagesResult> {
    return this.withLock(id, async () => {
      let project = await this.read(id)
      const dir = this.projectDir(id)
      const ffprobe = await this.deps.ffprobePath()
      const imported: ImageAsset[] = []
      const failed: ImportImagesResult['failed'] = []
      for (const entry of entries) {
        const { file } = entry
        try {
          const stat = await fs.stat(file)
          if (!stat.isFile()) throw new Error('No es un archivo')
          if (!hasImageExtension(file)) throw new Error('Extensión no soportada (PNG, JPEG o WebP)')
          const info = await probeImage(ffprobe, file)
          const dest = await copyUnique(file, path.join(dir, 'images/original'), entry.fileName)
          const asset: ImageAsset = {
            id: newId(),
            kind: 'image',
            name: entry.displayName ?? path.basename(dest),
            relativePath: toPortableRelative(dir, dest),
            width: info.width,
            height: info.height,
            format: info.format,
            sizeBytes: stat.size,
            importedAt: new Date().toISOString(),
            source: entry.source,
            upscaleStatus: isUhdOrLarger(info) ? 'done' : 'pending',
            ...(entry.generation ? { generation: entry.generation } : {}),
            ...(entry.libraryItemId ? { libraryItemId: entry.libraryItemId } : {}),
          }
          if (entry.generation) {
            await writeJsonAtomic(`${dest}.meta.json`, { assetId: asset.id, width: info.width, height: info.height, ...entry.generation })
          }
          imported.push(asset)
        } catch (error) {
          failed.push({ file: path.basename(file), error: (error as Error).message })
        }
      }
      if (imported.length > 0) {
        project = { ...project, assets: [...project.assets, ...imported] }
        const setBackground = !project.backgroundAssetId
        if (setBackground) project.backgroundAssetId = imported[0]?.id
        project = await this.write(project)
        if (setBackground) project = await this.refreshThumbnail(project)
      }
      return { imported, failed, project }
    })
  }

  /** Absolute path of an image asset (resolved safely inside the project). */
  async assetFile(id: string, assetId: string): Promise<{ asset: ImageAsset; file: string }> {
    const project = await this.read(id)
    const asset = project.assets.find((a) => a.id === assetId)
    if (!asset) throw new Error('Recurso no encontrado')
    return { asset, file: resolveInside(this.projectDir(id), asset.relativePath) }
  }

  /**
   * Links a manually upscaled image to its original. The result must be exactly 3840×2160:
   * `exact` requires the file to already match; `crop`/`fit` conform it with FFmpeg without distortion.
   * The original is never replaced or modified.
   */
  async importUpscaled(id: string, originalAssetId: string, file: string, mode: UpscaleMode): Promise<Project> {
    return this.withLock(id, async () => {
      const project = await this.read(id)
      const original = project.assets.find((a) => a.id === originalAssetId)
      if (!original) throw new Error('Imagen original no encontrada')
      if (original.source === 'upscaled') throw new Error('Esa imagen ya es una versión escalada')
      if (!hasImageExtension(file)) throw new Error('Extensión no soportada (PNG, JPEG o WebP)')
      const ffprobe = await this.deps.ffprobePath()
      const info = await probeImage(ffprobe, file)
      const dir = this.projectDir(id)
      const upscaledDir = path.join(dir, 'images/upscaled')
      await fs.mkdir(upscaledDir, { recursive: true })
      const baseName = path.basename(original.relativePath, path.extname(original.relativePath))

      let dest: string
      if (mode === 'exact') {
        if (info.width !== UHD.width || info.height !== UHD.height) {
          throw new Error(`La imagen mide ${info.width}×${info.height}; se requiere ${UHD.width}×${UHD.height}`)
        }
        dest = await copyUnique(file, upscaledDir, `${baseName}-4k${path.extname(file)}`)
      } else {
        dest = await uniquePath(upscaledDir, `${baseName}-4k-${mode}.png`)
        await conformTo4k(await this.deps.ffmpegPath(), file, dest, mode)
      }
      const result = await probeImage(ffprobe, dest)
      if (result.width !== UHD.width || result.height !== UHD.height) {
        await fs.rm(dest, { force: true })
        throw new Error(`Validación fallida: el resultado mide ${result.width}×${result.height}`)
      }
      const stat = await fs.stat(dest)
      const upscaled: ImageAsset = {
        id: newId(),
        kind: 'image',
        name: path.basename(dest),
        relativePath: toPortableRelative(dir, dest),
        width: result.width,
        height: result.height,
        format: result.format,
        sizeBytes: stat.size,
        importedAt: new Date().toISOString(),
        source: 'upscaled',
        upscaledOf: original.id,
        upscaleStatus: 'done',
      }
      const assets = project.assets.map((a) =>
        a.id === original.id ? { ...a, upscaleStatus: 'done' as const, upscaledAssetId: upscaled.id } : a,
      )
      assets.push(upscaled)
      logger.info('projects', `Versión 4K vinculada (${mode}) a ${original.name}`)
      return this.write({ ...project, assets })
    })
  }

  /** Removes an asset from the project and moves its file to the trash; unlinks upscale relations. */
  async deleteAsset(id: string, assetId: string): Promise<Project> {
    return this.withLock(id, async () => {
      const project = await this.read(id)
      const asset = project.assets.find((a) => a.id === assetId)
      if (!asset) throw new Error('Recurso no encontrado')
      const dir = this.projectDir(id)
      const file = resolveInside(dir, asset.relativePath)
      if (await pathExists(file)) await this.deps.trash(file)
      if (await pathExists(`${file}.meta.json`)) await this.deps.trash(`${file}.meta.json`)
      const assets = project.assets
        .filter((a) => a.id !== assetId)
        .map((a) => {
          if (a.upscaledAssetId === assetId) {
            const { upscaledAssetId: _u, ...rest } = a
            return { ...rest, upscaleStatus: isUhdOrLarger(a) ? ('done' as const) : ('pending' as const) }
          }
          if (a.upscaledOf === assetId) {
            const { upscaledOf: _o, ...rest } = a
            return rest
          }
          return a
        })
      let next: Project = { ...project, assets }
      const wasBackground = project.backgroundAssetId === assetId
      if (wasBackground) {
        next.backgroundAssetId = undefined
        next.thumbnailRelativePath = undefined
      }
      next = await this.write(next)
      return next
    })
  }

  /** Regenerates the dashboard thumbnail from the background image (best effort). */
  private async refreshThumbnail(project: Project): Promise<Project> {
    const bg = project.assets.find((a) => a.id === project.backgroundAssetId)
    if (!bg) return project
    const dir = this.projectDir(project.id)
    try {
      await fs.mkdir(path.join(dir, 'thumbnails'), { recursive: true })
      await createThumbnail(
        await this.deps.ffmpegPath(),
        resolveInside(dir, bg.relativePath),
        resolveInside(dir, THUMBNAIL_FILE),
      )
      return await this.write({ ...project, thumbnailRelativePath: THUMBNAIL_FILE })
    } catch (error) {
      logger.warn('projects', 'Miniatura no generada', (error as Error).message)
      return project
    }
  }

  private toSummary(p: Project): ProjectSummary {
    return {
      id: p.id,
      name: p.name,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      durationSec: p.durationSec,
      resolution: p.resolution,
      fps: p.fps,
      exportStatus: p.exportStatus,
      thumbnailRelativePath: p.thumbnailRelativePath,
      thumbnailUrl: p.thumbnailRelativePath ? projectMediaUrl(p.id, p.thumbnailRelativePath, p.updatedAt) : undefined,
    }
  }

  private async read(id: string): Promise<Project> {
    const file = path.join(this.projectDir(id), PROJECT_FILE)
    if (!(await pathExists(file))) throw new Error('El proyecto no existe')
    const project = migrateProject(await readJson(file))
    if (project.id !== id) throw new Error('El identificador del proyecto no coincide con su carpeta')
    return project
  }

  private async write(project: Project): Promise<Project> {
    const next = projectSchema.parse({ ...project, updatedAt: new Date().toISOString() })
    await writeJsonAtomic(path.join(this.projectDir(next.id), PROJECT_FILE), next)
    return next
  }

  private withLock<T>(id: string, task: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(id) ?? Promise.resolve()
    const run = previous.then(task, task)
    const tail = run.catch(() => undefined)
    this.locks.set(id, tail)
    void tail.then(() => {
      if (this.locks.get(id) === tail) this.locks.delete(id)
    })
    return run
  }
}
