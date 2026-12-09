import { randomInt, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { projectMediaUrl } from '@shared/ipc'
import type { ImportImagesResult } from '@shared/ipc'
import { DEFAULT_EXPORT_SETTINGS, PROJECT_SCHEMA_VERSION, projectSchema } from '@shared/schemas/project'
import type { ImageAsset, Project, ProjectPatch, ProjectSummary } from '@shared/schemas/project'
import { copyUnique, pathExists, readJson, writeJsonAtomic } from './fsUtils'
import { logger } from './logger'
import { createThumbnail, hasImageExtension, probeImage } from './media'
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
    return this.withLock(id, async () => {
      let project = await this.read(id)
      const dir = this.projectDir(id)
      const ffprobe = await this.deps.ffprobePath()
      const imported: ImageAsset[] = []
      const failed: ImportImagesResult['failed'] = []
      for (const file of files) {
        try {
          const stat = await fs.stat(file)
          if (!stat.isFile()) throw new Error('No es un archivo')
          if (!hasImageExtension(file)) throw new Error('Extensión no soportada (PNG, JPEG o WebP)')
          const info = await probeImage(ffprobe, file)
          const dest = await copyUnique(file, path.join(dir, 'images/original'))
          const asset: ImageAsset = {
            id: newId(),
            kind: 'image',
            name: path.basename(file),
            relativePath: toPortableRelative(dir, dest),
            width: info.width,
            height: info.height,
            format: info.format,
            sizeBytes: stat.size,
            importedAt: new Date().toISOString(),
            source: 'import',
            upscaleStatus: info.width >= 3840 && info.height >= 2160 ? 'done' : 'pending',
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
