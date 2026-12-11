import fs from 'node:fs/promises'
import path from 'node:path'
import { BrowserWindow, clipboard, ClipboardItem, dialog, nativeImage, shell } from 'electron'
import type { IpcMainInvokeEvent, OpenDialogOptions } from 'electron'
import { LIBRARY_KIND_EXTENSIONS, LIBRARY_KIND_LABELS } from '@shared/schemas/library'
import type { ImageGenerationService } from '../services/imageGeneration'
import type { JobManager } from '../services/jobs'
import type { LibraryService } from '../services/library'
import { probeImage, UHD } from '../services/media'
import type { EncoderInfo } from '@shared/schemas/settings'
import { renderProject } from '../services/render'
import type { FrameSource } from '../services/render'
import { handle } from './handle'
import { checkCodex, checkMediaTool, listEncoders, runDiagnostics, testEncoders } from '../services/dependencies'
import { logger } from '../services/logger'
import { dataLayout, resolveInside } from '../services/paths'
import type { ProjectService } from '../services/projects'
import type { SettingsService } from '../services/settings'
import { findExecutable } from '../services/tools'

export interface AppServices {
  settings: SettingsService
  projects: ProjectService
  library: LibraryService
  jobs: JobManager
  imageGen: ImageGenerationService
  /** Called when the data root changes so logs and folders follow it. */
  onDataRootChanged: () => Promise<void>
  /** Resolves the pending close once the renderer has flushed its saves. */
  onFlushDone: () => void
  /** Hidden engine window used by offline renders. */
  frameSource: () => FrameSource
}

export async function requireTool(name: 'ffmpeg' | 'ffprobe', configured: string): Promise<string> {
  const exe = await findExecutable(name, configured)
  if (!exe) throw new Error(`${name} no está disponible. Configura su ruta en Ajustes.`)
  return exe
}

async function openFiles(event: IpcMainInvokeEvent, options: OpenDialogOptions): Promise<string[] | null> {
  const win = BrowserWindow.fromWebContents(event.sender)
  const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  return res.canceled ? null : res.filePaths
}

const IMAGE_FILTER = [{ name: 'Imágenes', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]

export function registerIpc(services: AppServices): void {
  const { settings, projects, library, jobs, imageGen } = services

  handle('settings:get', () => settings.get())
  handle('settings:update', async (patch) => {
    const before = settings.get().dataRoot
    const next = await settings.update(patch)
    if (next.dataRoot !== before) await services.onDataRootChanged()
    return next
  })
  handle('settings:chooseDirectory', async ({ title }, event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const options = { title, properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'> }
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })

  handle('diagnostics:run', ({ testEncoders: doTest }) => runDiagnostics(settings.get(), { testEncoders: doTest }))
  handle('diagnostics:checkTool', ({ tool }) => {
    const s = settings.get()
    if (tool === 'codex') return checkCodex(s.codexPath)
    return checkMediaTool(tool, tool === 'ffmpeg' ? s.ffmpegPath : s.ffprobePath)
  })
  handle('diagnostics:testEncoders', async () => {
    const ffmpeg = await requireTool('ffmpeg', settings.get().ffmpegPath)
    return testEncoders(ffmpeg, await listEncoders(ffmpeg))
  })

  handle('projects:list', () => projects.list())
  handle('projects:create', async (input) => {
    const project = await projects.create(input)
    await settings.setLastOpenedProject(project.id)
    return project
  })
  handle('projects:open', async ({ id }) => {
    // Opening a project also analyses videos imported before background detection existed.
    const project = await projects.ensureVideoBackgrounds(id)
    await settings.setLastOpenedProject(id)
    return project
  })
  handle('projects:close', () => settings.setLastOpenedProject(undefined))
  handle('projects:update', ({ id, patch }) => projects.update(id, patch))
  handle('projects:duplicate', ({ id }) => projects.duplicate(id))
  handle('projects:rename', ({ id, name }) => projects.rename(id, name))
  handle('projects:delete', async ({ id }) => {
    await projects.delete(id)
    if (settings.get().lastOpenedProjectId === id) await settings.setLastOpenedProject(undefined)
  })
  handle('projects:revealFolder', async ({ id }) => {
    shell.showItemInFolder(path.join(projects.projectDir(id), 'project.json'))
  })
  handle('projects:lastOpened', async () => {
    const id = settings.get().lastOpenedProjectId
    if (!id) return null
    try {
      await projects.get(id)
      return id
    } catch {
      await settings.setLastOpenedProject(undefined)
      return null
    }
  })

  handle('projects:get', ({ id }) => projects.get(id))

  handle('assets:importImages', async ({ projectId, filePaths }, event) => {
    let files = filePaths
    if (!files) {
      const picked = await openFiles(event, {
        title: 'Importar imágenes',
        properties: ['openFile', 'multiSelections'],
        filters: IMAGE_FILTER,
      })
      if (!picked) return { imported: [], failed: [], project: await projects.get(projectId) }
      files = picked
    }
    // Only absolute paths chosen by the user (dialog or drop) are accepted.
    if (files.some((f) => !path.isAbsolute(f))) throw new Error('Se esperaban rutas absolutas')
    return projects.importImages(projectId, files)
  })
  handle('assets:reveal', ({ projectId, relativePath }) => {
    shell.showItemInFolder(resolveInside(projects.projectDir(projectId), relativePath))
  })

  handle('assets:importVideos', async ({ projectId, filePaths }, event) => {
    let files = filePaths
    if (!files) {
      const picked = await openFiles(event, {
        title: 'Importar vídeos',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Vídeos', extensions: ['mp4', 'mov', 'webm', 'mkv', 'm4v'] }],
      })
      if (!picked) return { imported: [], failed: [], project: await projects.get(projectId) }
      files = picked
    }
    if (files.some((f) => !path.isAbsolute(f))) throw new Error('Se esperaban rutas absolutas')
    return projects.addVideos(projectId, files.map((file) => ({ file, source: 'import' as const })))
  })
  handle('assets:importAudio', async ({ projectId, filePaths }, event) => {
    let files = filePaths
    if (!files) {
      const picked = await openFiles(event, {
        title: 'Importar sonidos',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Audio', extensions: ['wav', 'flac', 'mp3', 'ogg', 'm4a', 'aac', 'aiff', 'aif'] }],
      })
      if (!picked) return { imported: [], failed: [], project: await projects.get(projectId) }
      files = picked
    }
    if (files.some((f) => !path.isAbsolute(f))) throw new Error('Se esperaban rutas absolutas')
    return projects.addAudio(projectId, files.map((file) => ({ file, source: 'import' as const })))
  })
  handle('masks:importPng', async ({ projectId }, event) => {
    const picked = await openFiles(event, {
      title: 'Importar máscara PNG',
      properties: ['openFile'],
      filters: [{ name: 'PNG', extensions: ['png'] }],
    })
    return picked?.[0] ? projects.importMaskPng(projectId, picked[0]) : null
  })
  handle('assets:exportCopy', async ({ projectId, assetId }, event) => {
    const { asset, file } = await projects.assetFile(projectId, assetId)
    const win = BrowserWindow.fromWebContents(event.sender)
    const options = { title: 'Exportar copia de la imagen', defaultPath: asset.name }
    const res = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (res.canceled || !res.filePath) return null
    await fs.copyFile(file, res.filePath)
    return res.filePath
  })
  handle('assets:copyToClipboard', async ({ projectId, assetId }) => {
    const { file } = await projects.assetFile(projectId, assetId)
    const image = nativeImage.createFromPath(file)
    if (image.isEmpty()) throw new Error('No se pudo leer la imagen')
    const png = image.toPNG()
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })])
  })
  handle('assets:delete', ({ projectId, assetId }) => projects.deleteAsset(projectId, assetId))
  handle('assets:pickUpscaled', async ({ projectId, originalAssetId }, event) => {
    const picked = await openFiles(event, {
      title: 'Importar versión escalada a 4K (3840×2160)',
      properties: ['openFile'],
      filters: IMAGE_FILTER,
    })
    const filePath = picked?.[0]
    if (!filePath) return { status: 'cancelled' as const }
    const info = await probeImage(await requireTool('ffprobe', settings.get().ffprobePath), filePath)
    if (info.width === UHD.width && info.height === UHD.height) {
      return { status: 'imported' as const, project: await projects.importUpscaled(projectId, originalAssetId, filePath, 'exact') }
    }
    return { status: 'needsDecision' as const, filePath, width: info.width, height: info.height }
  })
  handle('assets:importUpscaled', ({ projectId, originalAssetId, filePath, mode }) => {
    if (!path.isAbsolute(filePath)) throw new Error('Se esperaba una ruta absoluta')
    return projects.importUpscaled(projectId, originalAssetId, filePath, mode)
  })

  handle('imageGen:providers', () => imageGen.listProviders())
  handle('imageGen:start', (input) => imageGen.start(input))
  handle('imageGen:litVersion', (input) => imageGen.startLitVersion(input))

  handle('jobs:list', () => jobs.list())
  handle('jobs:cancel', ({ id }) => jobs.cancel(id))
  handle('jobs:clearFinished', () => jobs.clearFinished())
  handle('jobs:reveal', ({ id }) => {
    const file = jobs.get(id)?.resultFiles?.at(-1)
    if (!file) throw new Error('Este trabajo no ha producido ningún archivo')
    shell.showItemInFolder(file)
  })

  let encoderCache: Promise<EncoderInfo[]> | null = null
  handle('render:start', async ({ projectId, targetSec }) => {
    const project = await projects.get(projectId)
    if (!project.layers.length && !project.backgroundAssetId) throw new Error('La escena está vacía')
    return jobs.enqueue({ kind: 'render', title: `Render · ${project.name}`, projectId }, async (ctx) => {
      const ffmpegPath = () => requireTool('ffmpeg', settings.get().ffmpegPath)
      // Encoders are proven with a real encode once per session (hardware can be listed but missing).
      encoderCache ??= ffmpegPath().then(async (f) => testEncoders(f, await listEncoders(f)))
      const working = (await encoderCache).filter((e) => e.usable === true)
      // Re-read at start: the queue may have waited while the user kept editing.
      const current = await projects.get(projectId)
      await renderProject(current, { targetSec }, {
        ffmpegPath,
        ffprobePath: () => requireTool('ffprobe', settings.get().ffprobePath),
        workingEncoders: async () => working,
        frameSource: services.frameSource,
        outputDir: (p) => settings.get().exportDir || path.join(projects.projectDir(p.id), 'renders'),
        projectDir: (p) => projects.projectDir(p.id),
      }, ctx)
    })
  })

  handle('library:get', () => library.get())
  handle('library:import', async ({ kind, category, filePaths }, event) => {
    let files = filePaths
    if (!files) {
      const picked = await openFiles(event, {
        title: `Importar a la biblioteca: ${LIBRARY_KIND_LABELS[kind]}`,
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: LIBRARY_KIND_LABELS[kind], extensions: LIBRARY_KIND_EXTENSIONS[kind] }],
      })
      if (!picked) return { imported: [], failed: [] }
      files = picked
    }
    if (files.some((f) => !path.isAbsolute(f))) throw new Error('Se esperaban rutas absolutas')
    return library.import(kind, files, category)
  })
  handle('library:update', ({ id, patch }) => library.update(id, patch))
  handle('library:delete', ({ id }) => library.delete(id))
  handle('library:reveal', async ({ id }) => shell.showItemInFolder(library.itemFile(await library.getItem(id))))
  handle('library:addCategory', ({ kind, name }) => library.addCategory(kind, name))
  handle('library:removeCategory', ({ kind, name }) => library.removeCategory(kind, name))
  handle('library:attachLicense', async ({ id }, event) => {
    const picked = await openFiles(event, { title: 'Adjuntar archivo de licencia', properties: ['openFile'] })
    return picked?.[0] ? library.attachLicenseFile(id, picked[0]) : null
  })
  handle('library:openLicense', async ({ id }) => {
    const item = await library.getItem(id)
    if (!item.license.licenseFile) throw new Error('El recurso no tiene archivo de licencia')
    const error = await shell.openPath(resolveInside(dataLayout(settings.get().dataRoot).library, item.license.licenseFile))
    if (error) throw new Error(error)
  })
  handle('library:addToProject', async ({ projectId, itemId }) => {
    const item = await library.getItem(itemId)
    if (item.kind === 'video') {
      const res = await projects.addVideos(projectId, [
        {
          file: library.itemFile(item),
          source: 'library',
          libraryItemId: item.id,
          displayName: item.name,
          seamlessLoop: item.media.seamlessLoop === true,
          ...(library.itemAudioFile(item) ? { audioFile: library.itemAudioFile(item) } : {}),
        },
      ])
      return { project: res.project, imported: res.imported.length, failed: res.failed }
    }
    if (item.kind === 'sound' || item.kind === 'music') {
      const res = await projects.addAudio(projectId, [{ file: library.itemFile(item), source: 'library', libraryItemId: item.id, displayName: item.name }])
      return { project: res.project, imported: res.imported.length, failed: res.failed }
    }
    if (!['image', 'texture'].includes(item.kind)) throw new Error('Este tipo de recurso aún no se puede añadir al proyecto')
    const res = await projects.addImages(projectId, [
      { file: library.itemFile(item), source: 'library', libraryItemId: item.id, displayName: item.name },
    ])
    return { project: res.project, imported: res.imported.length, failed: res.failed }
  })

  handle('app:openLogsFolder', async () => {
    const dir = dataLayout(settings.get().dataRoot).logs
    await fs.mkdir(dir, { recursive: true })
    const error = await shell.openPath(dir)
    if (error) throw new Error(error)
  })
  handle('app:clearCache', async () => {
    const dir = dataLayout(settings.get().dataRoot).cache
    await fs.mkdir(dir, { recursive: true })
    const entries = await fs.readdir(dir)
    for (const entry of entries) await fs.rm(path.join(dir, entry), { recursive: true, force: true })
    logger.info('app', `Caché limpiada (${entries.length} elementos)`)
    return { removedEntries: entries.length }
  })
  handle('app:flushDone', () => services.onFlushDone())
}
