import fs from 'node:fs/promises'
import path from 'node:path'
import { BrowserWindow, dialog, shell } from 'electron'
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
  /** Called when the data root changes so logs and folders follow it. */
  onDataRootChanged: () => Promise<void>
  /** Resolves the pending close once the renderer has flushed its saves. */
  onFlushDone: () => void
}

export async function requireTool(name: 'ffmpeg' | 'ffprobe', configured: string): Promise<string> {
  const exe = await findExecutable(name, configured)
  if (!exe) throw new Error(`${name} no está disponible. Configura su ruta en Ajustes.`)
  return exe
}

export function registerIpc(services: AppServices): void {
  const { settings, projects } = services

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
    const project = await projects.get(id)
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

  handle('assets:importImages', async ({ projectId, filePaths }, event) => {
    let files = filePaths
    if (!files) {
      const win = BrowserWindow.fromWebContents(event.sender)
      const options: Electron.OpenDialogOptions = {
        title: 'Importar imágenes',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Imágenes', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
      }
      const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      if (res.canceled) return { imported: [], failed: [], project: await projects.get(projectId) }
      files = res.filePaths
    }
    // Only absolute paths chosen by the user (dialog or drop) are accepted.
    if (files.some((f) => !path.isAbsolute(f))) throw new Error('Se esperaban rutas absolutas')
    return projects.importImages(projectId, files)
  })
  handle('assets:reveal', ({ projectId, relativePath }) => {
    shell.showItemInFolder(resolveInside(projects.projectDir(projectId), relativePath))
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
