import { randomInt, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { projectMediaUrl } from '@shared/ipc'
import type { ImportImagesResult } from '@shared/ipc'
import { DEFAULT_AUDIO_MASTER, DEFAULT_EXPORT_SETTINGS, PROJECT_SCHEMA_VERSION, projectSchema } from '@shared/schemas/project'
import type { Asset, AudioAsset, GenerationInfo, ImageAsset, Project, ProjectPatch, ProjectSummary, VideoAsset } from '@shared/schemas/project'
import { AUDIO_EXT, audioPeaks, storeAudio } from './audio'
import { copyUnique, pathExists, readJson, uniquePath, writeJsonAtomic } from './fsUtils'
import { logger } from './logger'
import { buildSolidMatte, conformTo4k, createThumbnail, hasImageExtension, measureLumaCurve, probeImage, probeMedia, UHD } from './media'
import type { FitMode } from './media'
import { PROJECT_SUBDIRS, resolveInside, toPortableRelative } from './paths'
import { storeLoopVideo } from './videoLoop'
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
  /** Fire-lit version of this image (only used as light reference, never upscaled). */
  litOf?: string
}

function isUhdOrLarger(size: { width: number; height: number }): boolean {
  return size.width >= UHD.width && size.height >= UHD.height
}

const VIDEO_EXT = ['.mp4', '.mov', '.webm', '.mkv', '.m4v']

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
      masks: [],
      audioTracks: [],
      audioMaster: { ...DEFAULT_AUDIO_MASTER },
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
            ...(entry.litOf ? { litOf: entry.litOf, upscaleStatus: 'none' as const } : {}),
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

  /** Validates (ffprobe) and copies video clips into videos/, never overwriting. */
  async addVideos(
    id: string,
    entries: Array<{
      file: string
      source: VideoAsset['source']
      libraryItemId?: string
      displayName?: string
      /** The file is already a baked seamless loop (library item): copy it as is. */
      seamlessLoop?: boolean
      /** Its already-baked sound (library item), copied next to it. */
      audioFile?: string
    }>,
  ): Promise<{ imported: VideoAsset[]; failed: Array<{ file: string; error: string }>; project: Project }> {
    return this.withLock(id, async () => {
      let project = await this.read(id)
      const dir = this.projectDir(id)
      const ffprobe = await this.deps.ffprobePath()
      const imported: VideoAsset[] = []
      const failed: Array<{ file: string; error: string }> = []
      for (const entry of entries) {
        try {
          if (!VIDEO_EXT.includes(path.extname(entry.file).toLowerCase())) throw new Error('Extensión no soportada (MP4, MOV, WebM)')
          await fs.stat(entry.file)
          const source = await probeMedia(ffprobe, entry.file)
          if (source.kind !== 'video' || !source.width || !source.height || !source.durationSec || !source.fps) {
            throw new Error('No es un vídeo válido')
          }
          const videosDir = path.join(dir, 'videos')
          const stored = entry.seamlessLoop
            ? {
                file: await copyUnique(entry.file, videosDir),
                seamlessLoop: true,
                ...(entry.audioFile ? { audioFile: await copyUnique(entry.audioFile, videosDir) } : {}),
              }
            : await storeLoopVideo({ ffmpeg: await this.deps.ffmpegPath(), ffprobe }, entry.file, videosDir, {
                fps: source.fps,
                hasAlpha: source.hasAlpha,
                hasAudio: !!source.channels,
              })
          const dest = stored.file
          const info = await probeMedia(ffprobe, dest)
          if (info.kind !== 'video' || !info.width || !info.height || !info.durationSec || !info.fps) {
            throw new Error('No es un vídeo válido')
          }
          const lumaCurve = await measureLumaCurve(await this.deps.ffmpegPath(), dest).catch((e: Error) => {
            logger.warn('projects', 'Curva de brillo no disponible', e.message)
            return undefined
          })
          imported.push({
            id: newId(),
            kind: 'video',
            name: entry.displayName ?? path.basename(dest),
            relativePath: toPortableRelative(dir, dest),
            width: info.width,
            height: info.height,
            durationSec: info.durationSec,
            fps: info.fps,
            codec: info.codec ?? '',
            hasAlpha: info.hasAlpha ?? false,
            ...(lumaCurve?.length ? { lumaCurve } : {}),
            ...(stored.seamlessLoop ? { seamlessLoop: true } : {}),
            ...('audioFile' in stored && stored.audioFile ? { audioRelativePath: toPortableRelative(dir, stored.audioFile) } : {}),
            ...(await this.analyseBackground(dir, dest, info)),
            sizeBytes: (await fs.stat(dest)).size,
            importedAt: new Date().toISOString(),
            source: entry.source,
            ...(entry.libraryItemId ? { libraryItemId: entry.libraryItemId } : {}),
          })
        } catch (error) {
          failed.push({ file: path.basename(entry.file), error: (error as Error).message })
        }
      }
      if (imported.length) project = await this.write({ ...project, assets: [...project.assets, ...imported] })
      return { imported, failed, project }
    })
  }

  /**
   * Copies sounds into audio/ (never overwriting), bakes a seamless-loop copy of long ones and measures
   * their waveform. Video files are rejected: their sound would need to be extracted first.
   */
  async addAudio(
    id: string,
    entries: Array<{ file: string; source: AudioAsset['source']; libraryItemId?: string; displayName?: string }>,
  ): Promise<{ imported: AudioAsset[]; failed: Array<{ file: string; error: string }>; project: Project }> {
    return this.withLock(id, async () => {
      let project = await this.read(id)
      const dir = this.projectDir(id)
      const ffprobe = await this.deps.ffprobePath()
      const ffmpeg = await this.deps.ffmpegPath()
      const imported: AudioAsset[] = []
      const failed: Array<{ file: string; error: string }> = []
      for (const entry of entries) {
        try {
          if (!AUDIO_EXT.includes(path.extname(entry.file).toLowerCase())) throw new Error('Extensión no soportada (WAV, FLAC, MP3, OGG, M4A, AIFF)')
          const info = await probeMedia(ffprobe, entry.file)
          if (info.kind !== 'audio' || !info.durationSec || !info.sampleRate || !info.channels) throw new Error('No es un archivo de audio válido')
          const stored = await storeAudio(ffmpeg, entry.file, path.join(dir, 'audio'), info.durationSec)
          const loopInfo = stored.loopFile ? await probeMedia(ffprobe, stored.loopFile) : undefined
          imported.push({
            id: newId(),
            kind: 'audio',
            name: entry.displayName ?? path.basename(entry.file),
            relativePath: toPortableRelative(dir, stored.file),
            ...(stored.loopFile && loopInfo?.durationSec
              ? { loopRelativePath: toPortableRelative(dir, stored.loopFile), loopDurationSec: loopInfo.durationSec }
              : {}),
            durationSec: info.durationSec,
            sampleRate: info.sampleRate,
            channels: info.channels,
            codec: info.codec ?? '',
            peaks: await audioPeaks(ffmpeg, stored.file, info.durationSec),
            sizeBytes: (await fs.stat(stored.file)).size,
            importedAt: new Date().toISOString(),
            source: entry.source,
            ...(entry.libraryItemId ? { libraryItemId: entry.libraryItemId } : {}),
          })
        } catch (error) {
          failed.push({ file: path.basename(entry.file), error: (error as Error).message })
        }
      }
      if (imported.length) project = await this.write({ ...project, assets: [...project.assets, ...imported] })
      return { imported, failed, project }
    })
  }

  /** Copies a PNG mask into masks/ and returns its project-relative path. */
  async importMaskPng(id: string, file: string): Promise<{ relativePath: string; width: number; height: number }> {
    const info = await probeImage(await this.deps.ffprobePath(), file)
    if (info.format !== 'png') throw new Error('Las máscaras importadas deben ser PNG')
    const dir = this.projectDir(id)
    const dest = await copyUnique(file, path.join(dir, 'masks'))
    return { relativePath: toPortableRelative(dir, dest), width: info.width, height: info.height }
  }

  /** Absolute path of an asset (resolved safely inside the project). */
  /**
   * Analyses videos imported before background detection existed (runs once per asset, when the
   * project is opened). Only `assets` changes, which editor autosaves never send, so it is safe while open.
   */
  async ensureVideoBackgrounds(id: string): Promise<Project> {
    const pending = (await this.read(id)).assets.filter((a) => a.kind === 'video' && !a.background)
    if (!pending.length) return this.read(id)
    return this.withLock(id, async () => {
      const project = await this.read(id)
      const dir = this.projectDir(id)
      const assets = await Promise.all(
        project.assets.map(async (a) => {
          if (a.kind !== 'video' || a.background) return a
          const file = resolveInside(dir, a.relativePath)
          return { ...a, ...(await this.analyseBackground(dir, file, a)) }
        }),
      )
      return this.write({ ...project, assets })
    })
  }

  /** Black-background detection + solid matte (see `buildSolidMatte`); never fails the import. */
  private async analyseBackground(
    dir: string,
    file: string,
    info: { width?: number; height?: number },
  ): Promise<Pick<VideoAsset, 'background' | 'solidMatteRelativePath'>> {
    if (!info.width || !info.height) return {}
    try {
      const matte = await uniquePath(path.dirname(file), `${path.basename(file, path.extname(file))}.matte.png`)
      const res = await buildSolidMatte(await this.deps.ffmpegPath(), { width: info.width, height: info.height }, file, matte)
      return res.blackBackground ? { background: 'black', solidMatteRelativePath: toPortableRelative(dir, matte) } : { background: 'other' }
    } catch (error) {
      logger.warn('projects', `Análisis de fondo no disponible para ${path.basename(file)}`, (error as Error).message)
      return { background: 'other' }
    }
  }

  async assetFile(id: string, assetId: string): Promise<{ asset: Asset; file: string }> {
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
      if (!original || original.kind !== 'image') throw new Error('Imagen original no encontrada')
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
      for (const extra of [
        asset.kind === 'audio' ? asset.loopRelativePath : undefined,
        asset.kind === 'video' ? asset.solidMatteRelativePath : undefined,
        asset.kind === 'video' ? asset.audioRelativePath : undefined,
      ]) {
        const f = extra ? resolveInside(dir, extra) : null
        if (f && (await pathExists(f))) await this.deps.trash(f)
      }
      const assets = project.assets
        .filter((a) => a.id !== assetId)
        .map((a): Asset => {
          if (a.kind !== 'image') return a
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
      // Tracks that used the sound go silent instead of pointing at a missing file.
      const audioTracks = project.audioTracks.map((t) => ({
        ...t,
        assetId: t.assetId === assetId ? '' : t.assetId,
        assetIds: t.assetIds.filter((x) => x !== assetId),
      }))
      let next: Project = { ...project, assets, audioTracks }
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
