import os from 'node:os'
import path from 'node:path'
import { SETTINGS_SCHEMA_VERSION, settingsSchema } from '@shared/schemas/settings'
import type { Settings, SettingsPatch } from '@shared/schemas/settings'
import { pathExists, readJson, writeJsonAtomic } from './fsUtils'
import { logger } from './logger'

export function defaultSettings(): Settings {
  return {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    dataRoot: path.join(os.homedir(), 'AmbienceStudio'),
    ffmpegPath: '',
    ffprobePath: '',
    codexPath: '',
    exportDir: '',
    maxConcurrentJobs: 1,
    previewQuality: 'medium',
  }
}

export class SettingsService {
  private current: Settings = defaultSettings()

  constructor(private readonly file: string) {}

  async load(): Promise<Settings> {
    if (await pathExists(this.file)) {
      try {
        const parsed = settingsSchema.safeParse(await readJson(this.file))
        if (parsed.success) {
          this.current = parsed.data
          return this.current
        }
        logger.warn('settings', 'settings.json inválido; se restauran valores por defecto', parsed.error.issues)
      } catch (error) {
        logger.warn('settings', 'No se pudo leer settings.json', error)
      }
    }
    // Honour an override (used by e2e tests) only when no settings exist yet.
    const override = process.env.AMBIENCE_DATA_ROOT
    this.current = { ...defaultSettings(), ...(override ? { dataRoot: override } : {}) }
    await this.persist()
    return this.current
  }

  get(): Settings {
    return this.current
  }

  async update(patch: SettingsPatch): Promise<Settings> {
    const next = settingsSchema.parse({ ...this.current, ...patch })
    if (!path.isAbsolute(next.dataRoot)) throw new Error('El directorio de datos debe ser una ruta absoluta')
    if (next.exportDir && !path.isAbsolute(next.exportDir)) throw new Error('El directorio de exportación debe ser absoluto')
    this.current = next
    await this.persist()
    return this.current
  }

  async setLastOpenedProject(id: string | undefined): Promise<void> {
    this.current = { ...this.current, lastOpenedProjectId: id }
    await this.persist()
  }

  private async persist(): Promise<void> {
    await writeJsonAtomic(this.file, this.current)
  }
}
