import { ipcMain } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { ipcInputSchemas } from '@shared/ipc'
import type { IpcChannel, IpcOutputs, IpcResult } from '@shared/ipc'
import type { z } from 'zod'
import { logger } from '../services/logger'

type Handler<C extends IpcChannel> = (
  input: z.output<(typeof ipcInputSchemas)[C]>,
  event: IpcMainInvokeEvent,
) => Promise<IpcOutputs[C]> | IpcOutputs[C]

let isTrustedSender: (event: IpcMainInvokeEvent) => boolean = () => true

export function setSenderValidator(fn: (event: IpcMainInvokeEvent) => boolean): void {
  isTrustedSender = fn
}

/** Registers a handler whose input is always validated with the channel's Zod schema. */
export function handle<C extends IpcChannel>(channel: C, handler: Handler<C>): void {
  const schema = ipcInputSchemas[channel]
  ipcMain.handle(channel, async (event, raw: unknown): Promise<IpcResult<IpcOutputs[C]>> => {
    if (!isTrustedSender(event)) {
      logger.warn('ipc', `Remitente no autorizado en ${channel}`)
      return { ok: false, error: 'Remitente no autorizado' }
    }
    const parsed = schema.safeParse(raw)
    if (!parsed.success) {
      logger.warn('ipc', `Entrada inválida en ${channel}`, parsed.error.issues)
      return { ok: false, error: `Datos no válidos: ${parsed.error.issues.map((i) => i.message).join('; ')}` }
    }
    try {
      const data = await handler(parsed.data as z.output<(typeof ipcInputSchemas)[C]>, event)
      return { ok: true, data }
    } catch (error) {
      logger.error('ipc', `Error en ${channel}`, error)
      return { ok: false, error: (error as Error).message || 'Error desconocido' }
    }
  })
}
