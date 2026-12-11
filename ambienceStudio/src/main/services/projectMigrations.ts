import { PROJECT_SCHEMA_VERSION, projectSchema } from '@shared/schemas/project'
import type { Project } from '@shared/schemas/project'

type Migration = (raw: Record<string, unknown>) => Record<string, unknown>

/** migrations[n] upgrades a document from schemaVersion n to n + 1. */
const migrations: Record<number, Migration> = {
  // v1 → v2: typed visual layers and masks. v1 never produced layers (the editor had none yet).
  1: (doc) => ({ ...doc, layers: [], masks: [] }),
  // v2 → v3: typed audio tracks. v2 only had empty placeholders (the editor never created them).
  2: (doc) => ({ ...doc, audioTracks: [] }),
}

export class ProjectVersionError extends Error {}

export function migrateProject(raw: unknown): Project {
  if (typeof raw !== 'object' || raw === null) throw new ProjectVersionError('project.json no es un objeto')
  let doc = { ...(raw as Record<string, unknown>) }
  let version = typeof doc.schemaVersion === 'number' ? doc.schemaVersion : 0
  if (version > PROJECT_SCHEMA_VERSION) {
    throw new ProjectVersionError(
      `El proyecto usa el formato v${version}, más reciente que el soportado (v${PROJECT_SCHEMA_VERSION}). Actualiza la aplicación.`,
    )
  }
  while (version < PROJECT_SCHEMA_VERSION) {
    const migrate = migrations[version]
    if (!migrate) throw new ProjectVersionError(`No hay migración desde la versión ${version}`)
    doc = migrate(doc)
    version += 1
    doc.schemaVersion = version
  }
  return projectSchema.parse(doc)
}
