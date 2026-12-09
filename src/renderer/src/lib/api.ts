import type { IpcChannel, IpcInput, IpcOutputs } from '@shared/ipc'

/** Typed IPC call that throws an Error with the main-process message on failure. */
export async function call<C extends IpcChannel>(
  channel: C,
  ...args: IpcInput<C> extends void | undefined ? [] : [IpcInput<C>]
): Promise<IpcOutputs[C]> {
  const result = await window.ambience.invoke(channel, ...args)
  if (!result.ok) throw new Error(result.error)
  return result.data
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
