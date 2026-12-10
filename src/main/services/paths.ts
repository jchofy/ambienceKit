import path from 'node:path'

export class PathEscapeError extends Error {
  constructor(relativePath: string) {
    super(`Ruta fuera del directorio permitido: ${relativePath}`)
  }
}

/** Resolves `relativePath` under `root`, rejecting anything that escapes it (.., absolute, symlink-free check). */
export function resolveInside(root: string, relativePath: string): string {
  if (path.isAbsolute(relativePath) || /^[a-zA-Z]:/.test(relativePath)) {
    throw new PathEscapeError(relativePath)
  }
  const base = path.resolve(root)
  const target = path.resolve(base, relativePath)
  const rel = path.relative(base, target)
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new PathEscapeError(relativePath)
  }
  return target
}

/** Converts an absolute path under `root` into a POSIX-style relative path for persistence. */
export function toPortableRelative(root: string, absolutePath: string): string {
  const rel = path.relative(path.resolve(root), path.resolve(absolutePath))
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new PathEscapeError(absolutePath)
  }
  return rel.split(path.sep).join('/')
}

export const PROJECT_SUBDIRS = [
  'images/original',
  'images/upscaled',
  'videos',
  'masks',
  'audio',
  'renders',
  'thumbnails',
] as const

export const LIBRARY_SUBDIRS = [
  'images',
  'textures',
  'videos',
  'masks',
  'sounds',
  'music',
  'presets',
  'licenses',
] as const

export function dataLayout(dataRoot: string) {
  return {
    root: dataRoot,
    projects: path.join(dataRoot, 'projects'),
    library: path.join(dataRoot, 'library'),
    presets: path.join(dataRoot, 'presets'),
    cache: path.join(dataRoot, 'cache'),
    logs: path.join(dataRoot, 'logs'),
  }
}

/** Makes a filename safe and keeps its extension; never returns an empty base. */
export function sanitizeFileName(name: string): string {
  const ext = path.extname(name).toLowerCase().replace(/[^a-z0-9.]/g, '')
  const base = path
    .basename(name, path.extname(name))
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
  return `${base || 'file'}${ext}`
}
