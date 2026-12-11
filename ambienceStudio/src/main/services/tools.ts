import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export type ToolName = 'ffmpeg' | 'ffprobe' | 'codex'

const EXTRA_DIRS = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', path.join(os.homedir(), '.local/bin')]

async function isExecutable(p: string): Promise<boolean> {
  try {
    const stat = await fs.stat(p)
    if (!stat.isFile()) return false
    await fs.access(p, process.platform === 'win32' ? constants.F_OK : constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Finds an executable: explicit configured path first, then PATH, then common install dirs.
 * GUI-launched apps on macOS get a minimal PATH, hence the extra directories.
 */
export async function findExecutable(name: ToolName, configured: string): Promise<string | null> {
  if (configured) return (await isExecutable(configured)) ? configured : null
  const exe = process.platform === 'win32' ? `${name}.exe` : name
  const dirs = [...(process.env.PATH ?? '').split(path.delimiter), ...EXTRA_DIRS].filter(Boolean)
  for (const dir of new Set(dirs)) {
    const candidate = path.join(dir, exe)
    if (await isExecutable(candidate)) return candidate
  }
  return null
}

/** PATH that includes the tool's own dir (codex is a node script that needs `node` resolvable). */
export function envWithToolDir(toolPath: string): NodeJS.ProcessEnv {
  const dirs = [path.dirname(toolPath), ...EXTRA_DIRS, ...(process.env.PATH ?? '').split(path.delimiter)]
  return { ...process.env, PATH: [...new Set(dirs.filter(Boolean))].join(path.delimiter) }
}
