import { pathToFileURL } from 'node:url'
import { net, protocol } from 'electron'
import { MEDIA_PROTOCOL } from '@shared/ipc'
import { idSchema } from '@shared/schemas/project'
import { logger } from './services/logger'
import { resolveInside } from './services/paths'

export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_PROTOCOL,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
    },
  ])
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
      return await net.fetch(pathToFileURL(absolute).toString(), { headers: request.headers })
    } catch (error) {
      logger.warn('protocol', `Recurso rechazado: ${request.url}`, (error as Error).message)
      return new Response('Forbidden', { status: 403 })
    }
  })
}
