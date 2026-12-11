import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { checkCodex, codexHome } from '../dependencies'
import { JobCancelledError } from '../jobs'
import type { JobContext } from '../jobs'
import { probeImage } from '../media'
import { envWithToolDir, findExecutable } from '../tools'
import type {
  GeneratedImageFile,
  ImageGenerationRequest,
  ImageGenerationResult,
  ImageProvider,
  ProviderAvailability,
} from './types'

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const POLL_MS = 2000
const KILL_GRACE_MS = 5000

export interface CodexProviderDeps {
  codexPath: () => string
  ffprobePath: () => Promise<string>
  /** Empty scratch directory used as Codex's working root for a run. */
  makeWorkDir: () => Promise<string>
  /** Overridable for tests. */
  codexHome?: () => string
  timeoutMs?: (variants: number) => number
}

/** Builds the instruction sent to Codex. The scene prompt is data inside it, passed as one argv element. */
export function buildCodexInstruction(request: ImageGenerationRequest): string {
  if (request.referenceImage) {
    return [
      'Edit the attached image with your built-in image generation tool, producing exactly 1 image.',
      'Keep the same wide 16:9 framing, composition and size as the attached image.',
      'Do not write code, do not create or edit files, do not use any CLI or API fallback, and do not ask questions.',
      'When finished, reply only with the absolute path of the edited image.',
      '',
      'EDIT:',
      request.prompt,
    ].join('\n')
  }
  const n = request.variants
  return [
    `Generate exactly ${n} separate image${n > 1 ? 's' : ''} with your built-in image generation tool${
      n > 1 ? ', one tool call per image, each a distinct variation of the same scene' : ''
    }.`,
    'Each image must be a wide horizontal 16:9 landscape image.',
    'Do not write code, do not create or edit files, do not use any CLI or API fallback, and do not ask questions.',
    'When finished, reply only with the absolute path of each generated image, one per line.',
    '',
    'SCENE PROMPT:',
    request.prompt,
  ].join('\n')
}

interface CodexEvent {
  type?: string
  thread_id?: string
  item?: { type?: string; text?: string; command?: string; status?: string; exit_code?: number | null }
  usage?: Record<string, number>
  error?: { message?: string }
  message?: string
}

/** Turns one JSONL event into a short log line (or null to skip). Exported for tests. */
export function describeCodexEvent(event: CodexEvent): { text: string; level: 'info' | 'warn' | 'error' } | null {
  switch (event.type) {
    case 'thread.started':
      return { text: `Sesión de Codex: ${event.thread_id ?? '?'}`, level: 'info' }
    case 'turn.started':
      return { text: 'Codex ha empezado a trabajar', level: 'info' }
    case 'item.started':
      if (event.item?.type === 'command_execution') return { text: `$ ${event.item.command ?? ''}`, level: 'info' }
      return null
    case 'item.completed': {
      const item = event.item
      if (item?.type === 'agent_message' && item.text) return { text: `Codex: ${item.text}`, level: 'info' }
      if (item?.type === 'command_execution') {
        return { text: `Comando terminado (código ${item.exit_code ?? '?'})`, level: item.exit_code ? 'warn' : 'info' }
      }
      if (item?.type === 'error') return { text: `Codex: ${item.text ?? 'error'}`, level: 'error' }
      return item?.type ? { text: `Paso completado: ${item.type}`, level: 'info' } : null
    }
    case 'turn.completed': {
      const u = event.usage
      return { text: u ? `Turno completado (tokens entrada ${u.input_tokens ?? '?'}, salida ${u.output_tokens ?? '?'})` : 'Turno completado', level: 'info' }
    }
    case 'turn.failed':
      return { text: `Turno fallido: ${event.error?.message ?? 'error desconocido'}`, level: 'error' }
    case 'error':
      return { text: `Error: ${event.message ?? event.error?.message ?? 'desconocido'}`, level: 'error' }
    default:
      return null
  }
}

/** Lists image files in `dir` modified at or after `sinceMs`, oldest first. */
export async function listNewImages(dir: string, sinceMs: number): Promise<string[]> {
  let names: string[]
  try {
    names = await fs.readdir(dir)
  } catch {
    return []
  }
  const found: Array<{ file: string; mtime: number }> = []
  for (const name of names) {
    if (!IMAGE_EXT.has(path.extname(name).toLowerCase())) continue
    const file = path.join(dir, name)
    const stat = await fs.stat(file).catch(() => null)
    if (stat?.isFile() && stat.mtimeMs >= sinceMs - 1000) found.push({ file, mtime: stat.mtimeMs })
  }
  return found.sort((a, b) => a.mtime - b.mtime).map((f) => f.file)
}

/**
 * Generates images through the locally installed, already-authenticated Codex CLI (`codex exec`),
 * which uses its built-in image_gen tool (no API key, no separately billed API).
 *
 * Verified behaviour (codex-cli 0.163): with `--json`, the first event is `thread.started` with a
 * `thread_id`; generated files land in `$CODEX_HOME/generated_images/<thread_id>/`. That directory is
 * how outputs are tied to this exact run.
 */
export class CodexImageProvider implements ImageProvider {
  readonly id = 'codex'
  readonly name = 'Codex CLI (image_gen)'

  constructor(private readonly deps: CodexProviderDeps) {}

  async checkAvailability(): Promise<ProviderAvailability> {
    const status = await checkCodex(this.deps.codexPath())
    if (!status.available) return { available: false, reason: status.error ?? 'Codex CLI no disponible' }
    if (!status.authFilePresent) return { available: false, reason: 'Codex no tiene sesión iniciada: ejecuta «codex login»' }
    if (status.imageGenerationEnabled === false) {
      return { available: false, reason: 'La función image_generation está desactivada en Codex' }
    }
    return { available: true }
  }

  async generate(request: ImageGenerationRequest, ctx: JobContext): Promise<ImageGenerationResult> {
    const exe = await findExecutable('codex', this.deps.codexPath())
    if (!exe) throw new Error('Codex CLI no encontrado. Configura su ruta en Ajustes.')
    const workDir = await this.deps.makeWorkDir()
    const home = (this.deps.codexHome ?? codexHome)()
    const timeoutMs = (this.deps.timeoutMs ?? ((n) => (6 + 4 * (n - 1)) * 60_000))(request.variants)
    const args = [
      'exec',
      '--skip-git-repo-check',
      '--json',
      '--color',
      'never',
      '--sandbox',
      'read-only',
      '--cd',
      workDir,
      ...(request.referenceImage ? ['-i', request.referenceImage] : []),
      // `-i` takes several files: `--` keeps the instruction from being read as one of them.
      '--',
      buildCodexInstruction(request),
    ]

    ctx.stage('Iniciando Codex', null)
    ctx.log(`Ejecutando ${exe} exec (sandbox read-only, timeout ${Math.round(timeoutMs / 60000)} min)`)
    const startedAt = Date.now()
    const child = spawn(exe, args, {
      cwd: workDir,
      env: envWithToolDir(exe),
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })

    let threadId: string | undefined
    let lastError: string | undefined
    let timedOut = false
    let foundCount = 0
    const stderrTail: string[] = []

    const kill = () => {
      if (child.exitCode !== null || child.signalCode !== null) return
      child.kill('SIGTERM')
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      }, KILL_GRACE_MS).unref()
    }
    const onAbort = () => {
      ctx.log('Cancelando Codex…', 'warn')
      kill()
    }
    ctx.signal.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => {
      timedOut = true
      ctx.log(`Tiempo máximo agotado (${Math.round(timeoutMs / 60000)} min)`, 'error')
      kill()
    }, timeoutMs)

    // Poll the run's output folder so progress reflects images actually written to disk.
    const poll = setInterval(() => {
      if (!threadId) return
      void listNewImages(path.join(home, 'generated_images', threadId), startedAt).then((files) => {
        if (files.length !== foundCount) {
          foundCount = files.length
          ctx.log(`Imagen ${foundCount}/${request.variants} escrita en disco`)
          ctx.stage(`Generando imágenes (${foundCount}/${request.variants})`, Math.min(foundCount / request.variants, 0.95))
        }
      })
    }, POLL_MS)

    createInterface({ input: child.stdout }).on('line', (line) => {
      let event: CodexEvent
      try {
        event = JSON.parse(line) as CodexEvent
      } catch {
        if (line.trim()) ctx.log(line)
        return
      }
      if (event.type === 'thread.started' && event.thread_id) {
        threadId = event.thread_id
        ctx.stage(`Generando imágenes (0/${request.variants})`, 0)
      }
      if (event.type === 'turn.failed' || event.type === 'error') {
        lastError = event.error?.message ?? event.message ?? lastError
      }
      const described = describeCodexEvent(event)
      if (described) ctx.log(described.text, described.level)
    })
    createInterface({ input: child.stderr }).on('line', (line) => {
      if (!line.trim() || line.startsWith('Reading additional input')) return
      stderrTail.push(line)
      if (stderrTail.length > 20) stderrTail.shift()
      ctx.log(line, 'warn')
    })

    const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
      child.once('error', reject)
      child.once('close', (code, signal) => resolve({ code, signal }))
    }).finally(() => {
      clearTimeout(timer)
      clearInterval(poll)
      ctx.signal.removeEventListener('abort', onAbort)
      void fs.rm(workDir, { recursive: true, force: true })
    })

    if (ctx.signal.aborted) throw new JobCancelledError()
    if (timedOut) throw new Error('Codex superó el tiempo máximo de generación')
    if (exit.code !== 0) {
      throw new Error(
        `Codex terminó con ${exit.signal ? `la señal ${exit.signal}` : `código ${exit.code}`}: ${
          lastError ?? stderrTail.at(-1) ?? 'sin detalles'
        }`,
      )
    }
    if (!threadId) throw new Error('No se pudo identificar la sesión de Codex (falta el evento thread.started)')

    ctx.stage('Validando imágenes', 0.97)
    const outDir = path.join(home, 'generated_images', threadId)
    const files = await listNewImages(outDir, startedAt)
    if (files.length === 0) {
      throw new Error(
        lastError ??
          'Codex terminó sin generar imágenes. Puede que la generación no esté disponible en modo no interactivo o que se haya agotado la cuota.',
      )
    }
    const ffprobe = await this.deps.ffprobePath()
    const images: GeneratedImageFile[] = []
    for (const file of files) {
      try {
        images.push({ path: file, ...(await probeImage(ffprobe, file)) })
      } catch (error) {
        ctx.log(`Archivo descartado ${path.basename(file)}: ${(error as Error).message}`, 'warn')
      }
    }
    if (images.length === 0) throw new Error('Ninguna de las imágenes generadas es válida')
    if (images.length !== request.variants) {
      ctx.log(`Se pidieron ${request.variants} variantes y Codex produjo ${images.length}`, 'warn')
    }
    ctx.log(`${images.length} imagen(es) válidas en ${outDir}`)
    return { images, runId: threadId }
  }
}
