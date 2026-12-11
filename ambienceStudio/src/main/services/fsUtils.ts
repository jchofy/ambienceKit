import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { sanitizeFileName } from './paths'

/** Writes a file atomically: temp file in the same dir + fsync + rename. */
export async function writeFileAtomic(filePath: string, data: string | Uint8Array): Promise<void> {
  const dir = path.dirname(filePath)
  await fs.mkdir(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(filePath)}.${randomBytes(6).toString('hex')}.tmp`)
  const handle = await fs.open(tmp, 'w')
  try {
    await handle.writeFile(data)
    await handle.sync()
  } finally {
    await handle.close()
  }
  try {
    await fs.rename(tmp, filePath)
  } catch (error) {
    await fs.rm(tmp, { force: true })
    throw error
  }
}

export async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  await writeFileAtomic(filePath, `${JSON.stringify(value, null, 2)}\n`)
}

export async function readJson(filePath: string): Promise<unknown> {
  return JSON.parse(await fs.readFile(filePath, 'utf8')) as unknown
}

export async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p)
    return true
  } catch {
    return false
  }
}

/**
 * Copies `source` into `destDir` under a sanitized name that never overwrites an existing file
 * (COPYFILE_EXCL guarantees no race either). Returns the absolute destination path.
 */
export async function copyUnique(source: string, destDir: string, preferredName?: string): Promise<string> {
  await fs.mkdir(destDir, { recursive: true })
  const safe = sanitizeFileName(preferredName ?? path.basename(source))
  const ext = path.extname(safe)
  const base = path.basename(safe, ext)
  for (let i = 0; i < 10_000; i++) {
    const candidate = path.join(destDir, i === 0 ? safe : `${base}-${i + 1}${ext}`)
    try {
      await fs.copyFile(source, candidate, constants.COPYFILE_EXCL)
      return candidate
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  throw new Error('No se pudo encontrar un nombre de archivo libre')
}

/** Returns a non-existing path in `dir` based on `preferredName` (name, name-2, name-3…). */
export async function uniquePath(dir: string, preferredName: string): Promise<string> {
  const safe = sanitizeFileName(preferredName)
  const ext = path.extname(safe)
  const base = path.basename(safe, ext)
  for (let i = 0; i < 10_000; i++) {
    const candidate = path.join(dir, i === 0 ? safe : `${base}-${i + 1}${ext}`)
    if (!(await pathExists(candidate))) return candidate
  }
  throw new Error('No se pudo encontrar un nombre de archivo libre')
}
