import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { CodexStatus, Diagnostics, EncoderInfo, ToolStatus } from '@shared/schemas/settings'
import { runProcess } from './process'
import { envWithToolDir, findExecutable } from './tools'
import type { ToolName } from './tools'

const KNOWN_ENCODERS: Record<string, Pick<EncoderInfo, 'codec' | 'hardware' | 'vendor'>> = {
  libx264: { codec: 'h264', hardware: false, vendor: 'cpu' },
  libx265: { codec: 'hevc', hardware: false, vendor: 'cpu' },
  h264_videotoolbox: { codec: 'h264', hardware: true, vendor: 'apple' },
  hevc_videotoolbox: { codec: 'hevc', hardware: true, vendor: 'apple' },
  h264_nvenc: { codec: 'h264', hardware: true, vendor: 'nvidia' },
  hevc_nvenc: { codec: 'hevc', hardware: true, vendor: 'nvidia' },
  h264_amf: { codec: 'h264', hardware: true, vendor: 'amd' },
  hevc_amf: { codec: 'hevc', hardware: true, vendor: 'amd' },
  h264_qsv: { codec: 'h264', hardware: true, vendor: 'intel' },
  hevc_qsv: { codec: 'hevc', hardware: true, vendor: 'intel' },
}

/** Parses `ffmpeg -hide_banner -encoders` keeping only the H.264/HEVC encoders we can drive. */
export function parseEncoderList(output: string): EncoderInfo[] {
  const found: EncoderInfo[] = []
  for (const line of output.split('\n')) {
    const match = /^\s*V[A-Z.]{5}\s+(\S+)/.exec(line)
    const name = match?.[1]
    if (!name) continue
    const known = KNOWN_ENCODERS[name]
    if (known) found.push({ name, ...known, usable: null })
  }
  return found
}

/** Parses `codex features list` and returns whether `image_generation` is enabled (null if absent). */
export function parseCodexImageGeneration(output: string): boolean | null {
  for (const line of output.split('\n')) {
    const cols = line.trim().split(/\s+/)
    if (cols[0] === 'image_generation') return cols.at(-1) === 'true'
  }
  return null
}

function firstLine(text: string): string {
  return text.split('\n').find((l) => l.trim())?.trim() ?? ''
}

export interface ToolPaths {
  ffmpegPath: string
  ffprobePath: string
  codexPath: string
}

export async function checkMediaTool(tool: 'ffmpeg' | 'ffprobe', configured: string): Promise<ToolStatus> {
  const exe = await findExecutable(tool, configured)
  if (!exe) {
    return {
      available: false,
      error: configured ? `No es ejecutable: ${configured}` : `${tool} no encontrado en PATH ni en rutas habituales`,
    }
  }
  try {
    const res = await runProcess(exe, ['-hide_banner', '-version'], { timeoutMs: 10_000 })
    if (res.code !== 0) return { available: false, path: exe, error: firstLine(res.stderr) || `código ${res.code}` }
    const version = /version\s+(\S+)/.exec(res.stdout)?.[1]
    return { available: true, path: exe, version }
  } catch (error) {
    return { available: false, path: exe, error: (error as Error).message }
  }
}

export function codexHome(): string {
  return process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
}

export async function checkCodex(configured: string): Promise<CodexStatus> {
  const exe = await findExecutable('codex' as ToolName, configured)
  let authFilePresent = false
  try {
    // Only existence is checked; the file is never read.
    await fs.access(path.join(codexHome(), 'auth.json'))
    authFilePresent = true
  } catch {
    // not logged in
  }
  if (!exe) {
    return { available: false, authFilePresent, imageGenerationEnabled: null, error: 'Codex CLI no encontrado' }
  }
  const env = envWithToolDir(exe)
  try {
    const ver = await runProcess(exe, ['--version'], { timeoutMs: 15_000, env })
    if (ver.code !== 0) {
      return { available: false, path: exe, authFilePresent, imageGenerationEnabled: null, error: firstLine(ver.stderr) }
    }
    const features = await runProcess(exe, ['features', 'list'], { timeoutMs: 15_000, env })
    return {
      available: true,
      path: exe,
      version: firstLine(ver.stdout).replace(/^codex-cli\s+/, ''),
      authFilePresent,
      imageGenerationEnabled: features.code === 0 ? parseCodexImageGeneration(features.stdout) : null,
    }
  } catch (error) {
    return {
      available: false,
      path: exe,
      authFilePresent,
      imageGenerationEnabled: null,
      error: (error as Error).message,
    }
  }
}

export async function listEncoders(ffmpegPath: string): Promise<EncoderInfo[]> {
  const res = await runProcess(ffmpegPath, ['-hide_banner', '-encoders'], { timeoutMs: 15_000 })
  return res.code === 0 ? parseEncoderList(res.stdout) : []
}

/** Encodes a few real frames with each encoder; listing alone doesn't prove the hardware exists. */
export async function testEncoders(ffmpegPath: string, encoders: EncoderInfo[]): Promise<EncoderInfo[]> {
  const results: EncoderInfo[] = []
  for (const enc of encoders) {
    const args = [
      '-hide_banner',
      '-nostdin',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=1280x720:rate=30',
      '-frames:v',
      '5',
      '-pix_fmt',
      'yuv420p',
      '-c:v',
      enc.name,
      '-b:v',
      '2M',
      '-f',
      'null',
      '-',
    ]
    try {
      const res = await runProcess(ffmpegPath, args, { timeoutMs: 30_000 })
      results.push(
        res.code === 0
          ? { ...enc, usable: true }
          : { ...enc, usable: false, error: firstLine(res.stderr) || (res.timedOut ? 'Tiempo agotado' : `código ${res.code}`) },
      )
    } catch (error) {
      results.push({ ...enc, usable: false, error: (error as Error).message })
    }
  }
  return results
}

export async function detectGpus(): Promise<string[]> {
  try {
    if (process.platform === 'darwin') {
      const res = await runProcess('/usr/sbin/system_profiler', ['SPDisplaysDataType', '-json'], { timeoutMs: 20_000 })
      const json = JSON.parse(res.stdout) as { SPDisplaysDataType?: Array<Record<string, unknown>> }
      return (json.SPDisplaysDataType ?? []).map((gpu) => {
        const name = String(gpu.sppci_model ?? gpu._name ?? 'GPU')
        const cores = gpu.sppci_cores ? ` (${String(gpu.sppci_cores)} núcleos)` : ''
        return `${name}${cores}`
      })
    }
    if (process.platform === 'linux') {
      const res = await runProcess('lspci', [], { timeoutMs: 10_000 })
      return res.stdout.split('\n').filter((l) => /VGA|3D controller/i.test(l)).map((l) => l.replace(/^\S+\s+/, ''))
    }
    if (process.platform === 'win32') {
      const res = await runProcess('powershell', ['-NoProfile', '-Command', '(Get-CimInstance Win32_VideoController).Name'], {
        timeoutMs: 15_000,
      })
      return res.stdout.split('\n').map((l) => l.trim()).filter(Boolean)
    }
  } catch {
    // best effort
  }
  return []
}

export async function runDiagnostics(paths: ToolPaths, options: { testEncoders: boolean }): Promise<Diagnostics> {
  const [ffmpeg, ffprobe, codex, gpu] = await Promise.all([
    checkMediaTool('ffmpeg', paths.ffmpegPath),
    checkMediaTool('ffprobe', paths.ffprobePath),
    checkCodex(paths.codexPath),
    detectGpus(),
  ])
  let encoders: EncoderInfo[] = []
  if (ffmpeg.available && ffmpeg.path) {
    encoders = await listEncoders(ffmpeg.path)
    if (options.testEncoders) encoders = await testEncoders(ffmpeg.path, encoders)
  }
  return {
    ffmpeg,
    ffprobe,
    codex,
    encoders,
    gpu,
    platform: process.platform,
    arch: process.arch,
    checkedAt: new Date().toISOString(),
  }
}
