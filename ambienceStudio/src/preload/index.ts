import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { AmbienceApi, IpcChannel, MainEventName } from '@shared/ipc'
import { ipcInputSchemas, MAIN_EVENT_NAMES } from '@shared/ipc'

const channels = new Set<string>(Object.keys(ipcInputSchemas))

const api: AmbienceApi = {
  invoke: ((channel: IpcChannel, input?: unknown) => {
    if (!channels.has(channel)) return Promise.resolve({ ok: false, error: `Canal desconocido: ${channel}` })
    return ipcRenderer.invoke(channel, input)
  }) as AmbienceApi['invoke'],
  on: (event, listener) => {
    if (!MAIN_EVENT_NAMES.includes(event as MainEventName)) throw new Error(`Evento desconocido: ${event}`)
    const wrapped = (_e: Electron.IpcRendererEvent, payload: unknown) => listener(payload as never)
    ipcRenderer.on(event, wrapped)
    return () => ipcRenderer.removeListener(event, wrapped)
  },
  getPathForFile: (file) => webUtils.getPathForFile(file),
}

contextBridge.exposeInMainWorld('ambience', api)
