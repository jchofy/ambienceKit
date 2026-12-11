import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { app, BrowserWindow, shell } from 'electron'
import { registerIpc, requireTool } from './ipc/register'
import { setSenderValidator } from './ipc/handle'
import { handleMediaProtocol, registerMediaScheme } from './protocol'
import { createRenderWindowSource } from './renderWindow'
import { logger } from './services/logger'
import { dataLayout, LIBRARY_SUBDIRS } from './services/paths'
import { CodexImageProvider } from './services/imageProviders/codex'
import { ImageGenerationService } from './services/imageGeneration'
import { JobManager } from './services/jobs'
import { LibraryService } from './services/library'
import { ProjectService } from './services/projects'
import { SettingsService } from './services/settings'

const rendererDevUrl = process.env.ELECTRON_RENDERER_URL
const rendererIndex = path.join(import.meta.dirname, '../renderer/index.html')

// Isolated profile for automated tests.
if (process.env.AMBIENCE_USER_DATA) app.setPath('userData', process.env.AMBIENCE_USER_DATA)

registerMediaScheme()

const settings = new SettingsService(path.join(app.getPath('userData'), 'settings.json'))
const projects = new ProjectService({
  projectsDir: () => dataLayout(settings.get().dataRoot).projects,
  ffmpegPath: () => requireTool('ffmpeg', settings.get().ffmpegPath),
  ffprobePath: () => requireTool('ffprobe', settings.get().ffprobePath),
  trash: (p) => shell.trashItem(p),
})

const library = new LibraryService({
  libraryDir: () => dataLayout(settings.get().dataRoot).library,
  ffprobePath: () => requireTool('ffprobe', settings.get().ffprobePath),
  ffmpegPath: () => requireTool('ffmpeg', settings.get().ffmpegPath),
  trash: (p) => shell.trashItem(p),
  // Packaged: electron-builder copies resources/library next to the app; dev: the repo folder.
  builtinDir: () => (app.isPackaged ? path.join(process.resourcesPath, 'library') : path.join(app.getAppPath(), 'resources/library')),
})
const jobs = new JobManager(
  () => settings.get().maxConcurrentJobs,
  (state) => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send('jobs:update', state)
  },
)
const imageGen = new ImageGenerationService(jobs, projects)
imageGen.register(
  new CodexImageProvider({
    codexPath: () => settings.get().codexPath,
    ffprobePath: () => requireTool('ffprobe', settings.get().ffprobePath),
    makeWorkDir: async () => {
      const dir = path.join(dataLayout(settings.get().dataRoot).cache, 'codex-runs', randomUUID())
      await fs.mkdir(dir, { recursive: true })
      return dir
    },
  }),
)

async function ensureDataLayout(): Promise<void> {
  const layout = dataLayout(settings.get().dataRoot)
  for (const dir of [layout.projects, layout.presets, layout.cache, layout.logs]) await fs.mkdir(dir, { recursive: true })
  for (const sub of LIBRARY_SUBDIRS) await fs.mkdir(path.join(layout.library, sub), { recursive: true })
  logger.setDirectory(layout.logs)
}

function isTrustedUrl(url: string): boolean {
  if (rendererDevUrl) return url.startsWith(rendererDevUrl)
  return url.startsWith('file://')
}

let flushWaiter: (() => void) | null = null
let allowClose = false
let quitting = false

app.on('before-quit', () => {
  quitting = true
})

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1600,
    height: 960,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    backgroundColor: '#0d0d10',
    title: 'Ambience Studio',
    webPreferences: {
      preload: path.join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  })
  win.once('ready-to-show', () => win.show())

  // No in-app navigation or popups; external links open in the system browser.
  win.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedUrl(url)) event.preventDefault()
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  // Give the renderer a chance to flush pending autosaves before closing.
  win.on('close', (event) => {
    if (allowClose) return
    event.preventDefault()
    const finish = () => {
      flushWaiter = null
      allowClose = true
      // Our preventDefault cancelled any pending quit; resume it once saves are flushed.
      if (quitting) app.quit()
      else win.close()
    }
    flushWaiter = finish
    setTimeout(() => flushWaiter === finish && finish(), 3000)
    win.webContents.send('app:flushRequest')
  })

  if (rendererDevUrl) void win.loadURL(rendererDevUrl)
  else void win.loadFile(rendererIndex)
  return win
}

app.whenReady().then(async () => {
  await settings.load()
  await ensureDataLayout()
  logger.info('app', `Ambience Studio ${app.getVersion()} — datos en ${settings.get().dataRoot}`)

  setSenderValidator((event) => isTrustedUrl(event.senderFrame?.url ?? ''))
  handleMediaProtocol({
    projects: () => dataLayout(settings.get().dataRoot).projects,
    library: () => dataLayout(settings.get().dataRoot).library,
  })
  registerIpc({
    settings,
    projects,
    library,
    jobs,
    imageGen,
    onDataRootChanged: async () => {
      await ensureDataLayout()
      await library.seedBuiltins().catch((e: Error) => logger.warn('library', 'No se pudieron añadir los recursos incluidos', e.message))
    },
    onFlushDone: () => flushWaiter?.(),
    frameSource: createRenderWindowSource,
  })

  createWindow()
  // Built-in resources (fires…) join the library in the background; the window does not wait for the copy.
  void library.seedBuiltins().catch((e: Error) => logger.warn('library', 'No se pudieron añadir los recursos incluidos', e.message))
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      allowClose = false
      createWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
