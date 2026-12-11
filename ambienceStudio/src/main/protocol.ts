import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { protocol } from 'electron'
import { MEDIA_PROTOCOL } from '@shared/ipc'
import { idSchema } from '@shared/schemas/project'
import { logger } from './services/logger'
import { parseRange } from './services/httpRange'
import { resolveInside } from './services/paths'

const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.aif': 'audio/aiff',
  '.aiff': 'audio/aiff',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
}

export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_PROTOCOL,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
    },
  ])
}

function fileResponse(absolute: string, request: Request): Response {
  const stat = fs.statSync(absolute)
  if (!stat.isFile()) return new Response('Not found', { status: 404 })
  const headers = new Headers({
    'Content-Type': MIME[path.extname(absolute).toLowerCase()] ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    // WebGL may only upload CORS-clean media; files are already restricted to dataRoot.
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-cache',
  })
  const range = parseRange(request.headers.get('range'), stat.size)
  if (range === 'invalid') {
    headers.set('Content-Range', `bytes */${stat.size}`)
    return new Response(null, { status: 416, headers })
  }
  // Range support is what lets <video>/<audio> seek, which frame-accurate rendering depends on.
  const { start, end } = range ?? { start: 0, end: stat.size - 1 }
  headers.set('Content-Length', String(end - start + 1))
  if (range) headers.set('Content-Range', `bytes ${start}-${end}/${stat.size}`)
  const body = request.method === 'HEAD' ? null : (Readable.toWeb(fs.createReadStream(absolute, { start, end })) as ReadableStream)
  return new Response(body, { status: range ? 206 : 200, headers })
}

/**
 * Serves `ambience://project/<id>/<relative path>` and `ambience://library/<relative path>`.
 * Only files inside the configured data root can be reached.
 */
export function handleMediaProtocol(dirs: { projects: () => string; library: () => string }): void {
  protocol.handle(MEDIA_PROTOCOL, async (request) => {
    try {
      const url = new URL(request.url)
      const segments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
      let absolute: string
      if (url.host === 'project') {
        const [projectId, ...rest] = segments
        if (!projectId || !idSchema.safeParse(projectId).success || rest.length === 0) {
          return new Response('Bad request', { status: 400 })
        }
        absolute = resolveInside(dirs.projects(), [projectId, ...rest].join('/'))
      } else if (url.host === 'library') {
        absolute = resolveInside(dirs.library(), segments.join('/'))
      } else {
        return new Response('Not found', { status: 404 })
      }
      if (!fs.existsSync(absolute)) return new Response('Not found', { status: 404 })
      return fileResponse(absolute, request)
    } catch (error) {
      logger.warn('protocol', `Recurso rechazado: ${request.url}`, (error as Error).message)
      return new Response('Forbidden', { status: 403 })
    }
  })
}
