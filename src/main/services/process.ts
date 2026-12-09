import { spawn } from 'node:child_process'

export interface RunResult {
  code: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
  timedOut: boolean
}

export interface RunOptions {
  timeoutMs?: number
  signal?: AbortSignal
  cwd?: string
  /** Max captured bytes per stream (older output is dropped). */
  maxOutputBytes?: number
  env?: NodeJS.ProcessEnv
}

/**
 * Runs an executable with an argument array (never through a shell) and captures its output.
 * Resolves on exit; rejects only if the process cannot be spawned.
 */
export function runProcess(command: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> {
  const { timeoutMs = 30_000, signal, cwd, maxOutputBytes = 4 * 1024 * 1024, env } = options
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: env ?? process.env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const append = (current: string, chunk: Buffer) => {
      const next = current + chunk.toString('utf8')
      return next.length > maxOutputBytes ? next.slice(next.length - maxOutputBytes) : next
    }
    child.stdout.on('data', (c: Buffer) => (stdout = append(stdout, c)))
    child.stderr.on('data', (c: Buffer) => (stderr = append(stderr, c)))

    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, timeoutMs)
    const onAbort = () => child.kill('SIGTERM')
    signal?.addEventListener('abort', onAbort, { once: true })

    child.once('error', (error) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      reject(error)
    })
    child.once('close', (code, sig) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve({ code, signal: sig, stdout, stderr, timedOut })
    })
  })
}
