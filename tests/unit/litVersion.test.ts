import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ImageGenerationService } from '../../src/main/services/imageGeneration'
import type { ImageGenerationRequest, ImageProvider } from '../../src/main/services/imageProviders/types'
import { JobManager } from '../../src/main/services/jobs'
import { ProjectService } from '../../src/main/services/projects'
import { findExecutable } from '../../src/main/services/tools'
import { FIRE_LIT_EDIT_PROMPT } from '../../src/shared/prompts'

let tmp: string
let png: string
let projects: ProjectService

beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ambience-lit-'))
  const ffmpeg = (await findExecutable('ffmpeg', ''))!
  const ffprobe = (await findExecutable('ffprobe', ''))!
  png = path.join(tmp, 'scene.png')
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1672x940', '-frames:v', '1', png])
  await fs.mkdir(path.join(tmp, 'projects'))
  projects = new ProjectService({
    projectsDir: () => path.join(tmp, 'projects'),
    ffmpegPath: async () => ffmpeg,
    ffprobePath: async () => ffprobe,
    trash: (p) => fs.rm(p, { recursive: true }),
  })
})

afterAll(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('versión encendida para «Luz de chimenea»', () => {
  it('edita el fondo con Codex, guarda la imagen como luz (litOf) y pide asignarla a la capa', async () => {
    const requests: ImageGenerationRequest[] = []
    const provider: ImageProvider = {
      id: 'codex',
      name: 'Fake',
      checkAvailability: async () => ({ available: true }),
      generate: async (req) => {
        requests.push(req)
        return { images: [{ path: png, width: 1672, height: 940, format: 'png' }], runId: 'thread-1' }
      },
    }
    const jobs = new JobManager(() => 1, () => undefined)
    const service = new ImageGenerationService(jobs, projects)
    service.register(provider)

    const created = await projects.create({ name: 'Navidad', durationSec: 30 })
    const { project } = await projects.addImages(created.id, [{ file: png, source: 'import' }])
    const layerId = 'light-1'
    const layer = { id: layerId, name: 'Luz', type: 'fireLight' as const, visible: true, locked: false, opacity: 1, blendMode: 'normal' as const, transform: { x: 0.5, y: 0.5, width: 1, height: 1, rotation: 0 }, maskInvert: false, seed: 1, params: {} }
    await projects.update(created.id, { layers: [layer] })

    const job = await jobs.waitFor((await service.startLitVersion({ projectId: created.id, layerId })).id)
    expect(job.error ?? '').toBe('')
    expect(job.status).toBe('succeeded')
    expect(job.assignTo).toEqual({ layerId, param: 'litAssetId' })

    // The provider edited the background file itself.
    const bgFile = (await projects.assetFile(created.id, project.backgroundAssetId!)).file
    expect(requests).toEqual([{ prompt: FIRE_LIT_EDIT_PROMPT, variants: 1, referenceImage: bgFile }])

    const after = await projects.get(created.id)
    const lit = after.assets.find((a) => a.id === job.resultAssetIds[0])
    expect(lit).toMatchObject({ kind: 'image', litOf: project.backgroundAssetId, upscaleStatus: 'none' })
    expect(after.backgroundAssetId).toBe(project.backgroundAssetId) // the background never changes
  })

  it('rechaza proyectos sin fondo o capas que no existen', async () => {
    const jobs = new JobManager(() => 1, () => undefined)
    const service = new ImageGenerationService(jobs, projects)
    const created = await projects.create({ name: 'Vacío', durationSec: 30 })
    service.register({ id: 'codex', name: 'Fake', checkAvailability: async () => ({ available: true }), generate: async () => ({ images: [] }) })
    await expect(service.startLitVersion({ projectId: created.id, layerId: 'nope' })).rejects.toThrow('no existe')
  })
})
