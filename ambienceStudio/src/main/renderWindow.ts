import path from 'node:path'
import { BrowserWindow } from 'electron'
import type { LoopPlan } from '@shared/engine/loopPlan'
import type { Project } from '@shared/schemas/project'
import type { FrameSource } from './services/render'

const rendererDevUrl = process.env.ELECTRON_RENDERER_URL
const renderPage = path.join(import.meta.dirname, '../renderer/render.html')

/**
 * Hidden window hosting `render.html` (the engine without UI). Frames come back from
 * `harness.frame(i)` as a Uint8Array through Electron's structured-clone serialisation.
 */
export function createRenderWindowSource(): FrameSource {
  let win: BrowserWindow | null = null
  const call = async <T>(code: string): Promise<T> => {
    if (!win || win.isDestroyed()) throw new Error('La ventana de render se cerró')
    return (await win.webContents.executeJavaScript(code, true)) as T
  }
  return {
    async open(project: Project, width: number, height: number): Promise<LoopPlan> {
      win = new BrowserWindow({
        show: false,
        width: 320,
        height: 180,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
      })
      const ready = new Promise<void>((resolve) => {
        const check = () => (win?.webContents.getTitle() === 'ready' ? resolve() : setTimeout(check, 50))
        win!.webContents.once('did-finish-load', check)
      })
      if (rendererDevUrl) await win.loadURL(`${rendererDevUrl}/render.html`)
      else await win.loadFile(renderPage)
      await ready
      await call(`harness.init(${width}, ${height})`)
      await call(`harness.load(${JSON.stringify(project)})`)
      const plan = await call<LoopPlan | null>('harness.loopPlan()')
      if (!plan) throw new Error('El motor no devolvió el plan del bucle')
      return plan
    },
    async frame(index: number): Promise<Uint8Array> {
      const px = await call<Uint8Array>(`harness.frame(${index})`)
      return px instanceof Uint8Array ? px : new Uint8Array(px as ArrayBufferLike)
    },
    async close(): Promise<void> {
      if (win && !win.isDestroyed()) win.destroy()
      win = null
    },
  }
}
