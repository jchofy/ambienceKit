import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { migrateProject, ProjectVersionError } from '../../src/main/services/projectMigrations'
import { PROJECT_FILE, ProjectService } from '../../src/main/services/projects'
import { findExecutable } from '../../src/main/services/tools'

let root: string
let ffmpeg: string
let ffprobe: string
let samplePng: string
let service: ProjectService
const trashed: string[] = []

beforeAll(async () => {
  const f = await findExecutable('ffmpeg', '')
  const p = await findExecutable('ffprobe', '')
  if (!f || !p) throw new Error('ffmpeg/ffprobe son necesarios para estas pruebas')
  ffmpeg = f
  ffprobe = p
  const assets = await fs.mkdtemp(path.join(os.tmpdir(), 'ambience-assets-'))
  samplePng = path.join(assets, 'cabin test.png')
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1672x940', '-frames:v', '1', samplePng])
})

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'ambience-projects-'))
  trashed.length = 0
  service = new ProjectService({
    projectsDir: () => root,
    ffmpegPath: async () => ffmpeg,
    ffprobePath: async () => ffprobe,
    trash: async (p) => {
      trashed.push(p)
      await fs.rm(p, { recursive: true })
    },
  })
})

afterAll(async () => {
  await fs.rm(path.dirname(samplePng), { recursive: true, force: true })
})

describe('ProjectService', () => {
  it('creates a project with folder layout and default export settings', async () => {
    const p = await service.create({ name: 'Rainy Cabin', durationSec: 30 })
    const dir = path.join(root, p.id)
    for (const sub of ['images/original', 'images/upscaled', 'masks', 'audio', 'renders', 'thumbnails']) {
      expect((await fs.stat(path.join(dir, sub))).isDirectory()).toBe(true)
    }
    expect(p.exportSettings).toMatchObject({ codec: 'hevc', fps: 30, bitrateKbps: 15000, gopFrames: 60 })
    expect(p.resolution).toEqual({ width: 3840, height: 2160 })
    const list = await service.list()
    expect(list.map((x) => x.name)).toEqual(['Rainy Cabin'])
  })

  it('renames, updates and persists changes', async () => {
    const p = await service.create({ name: 'A', durationSec: 60 })
    await service.rename(p.id, 'B')
    await service.update(p.id, { durationSec: 600, fps: 60 })
    const reopened = await service.get(p.id)
    expect(reopened).toMatchObject({ name: 'B', durationSec: 600, fps: 60 })
  })

  it('serialises concurrent updates without losing fields', async () => {
    const p = await service.create({ name: 'C', durationSec: 60 })
    await Promise.all([service.update(p.id, { fps: 25 }), service.update(p.id, { seed: 42 }), service.update(p.id, { durationSec: 90 })])
    expect(await service.get(p.id)).toMatchObject({ fps: 25, seed: 42, durationSec: 90 })
  })

  it('imports a real image, stores a relative path, sets background and thumbnail', async () => {
    const p = await service.create({ name: 'Img', durationSec: 30 })
    const res = await service.importImages(p.id, [samplePng])
    expect(res.failed).toEqual([])
    const asset = res.imported[0]!
    expect(asset).toMatchObject({ width: 1672, height: 940, format: 'png', upscaleStatus: 'pending', source: 'import' })
    expect(asset.relativePath).toBe('images/original/cabin-test.png')
    expect(res.project.backgroundAssetId).toBe(asset.id)
    expect(res.project.thumbnailRelativePath).toBe('thumbnails/cover.jpg')
    await fs.access(path.join(root, p.id, 'thumbnails/cover.jpg'))
    // A second import of the same file never overwrites the first.
    const again = await service.importImages(p.id, [samplePng])
    expect(again.imported[0]!.relativePath).toBe('images/original/cabin-test-2.png')
  })

  it('rejects files that are not valid images', async () => {
    const p = await service.create({ name: 'Bad', durationSec: 30 })
    const fake = path.join(root, 'fake.png')
    await fs.writeFile(fake, 'not an image')
    const txt = path.join(root, 'notes.txt')
    await fs.writeFile(txt, 'hello')
    const res = await service.importImages(p.id, [fake, txt])
    expect(res.imported).toEqual([])
    expect(res.failed).toHaveLength(2)
  })

  it('rejects a background asset that does not belong to the project', async () => {
    const p = await service.create({ name: 'Bg', durationSec: 30 })
    await expect(service.update(p.id, { backgroundAssetId: 'nope' })).rejects.toThrow()
  })

  it('duplicates a project with a new id and without renders', async () => {
    const p = await service.create({ name: 'Orig', durationSec: 30 })
    await service.importImages(p.id, [samplePng])
    await fs.writeFile(path.join(root, p.id, 'renders', 'big.mp4'), 'x')
    const copy = await service.duplicate(p.id)
    expect(copy.id).not.toBe(p.id)
    expect(copy.name).toBe('Orig (copia)')
    expect(copy.exportStatus).toBe('never')
    await fs.access(path.join(root, copy.id, 'images/original/cabin-test.png'))
    expect(await fs.readdir(path.join(root, copy.id, 'renders'))).toEqual([])
    const copyProject = await service.get(copy.id)
    expect(copyProject.assets).toHaveLength(1)
  })

  it('deletes through the trash callback', async () => {
    const p = await service.create({ name: 'Del', durationSec: 30 })
    await service.delete(p.id)
    expect(trashed).toEqual([path.join(root, p.id)])
    expect(await service.list()).toEqual([])
  })

  it('refuses ids that escape the projects folder', async () => {
    await expect(service.get('../etc')).rejects.toThrow()
  })

  it('skips corrupt projects when listing', async () => {
    await service.create({ name: 'Good', durationSec: 30 })
    await fs.mkdir(path.join(root, 'broken'))
    await fs.writeFile(path.join(root, 'broken', PROJECT_FILE), '{oops')
    expect((await service.list()).map((x) => x.name)).toEqual(['Good'])
  })
})

describe('migrateProject', () => {
  it('rejects documents from a newer app version', () => {
    expect(() => migrateProject({ schemaVersion: 99 })).toThrow(ProjectVersionError)
  })
  it('rejects documents without a known migration path', () => {
    expect(() => migrateProject({ name: 'x' })).toThrow(ProjectVersionError)
  })
  it('rejects non-objects', () => {
    expect(() => migrateProject(null)).toThrow(ProjectVersionError)
  })
})

describe('upscale workflow', () => {
  let uhd: string
  let wide: string
  beforeAll(() => {
    const dir = path.dirname(samplePng)
    uhd = path.join(dir, 'exact-4k.png')
    wide = path.join(dir, 'wide.png')
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=3840x2160', '-frames:v', '1', uhd])
    execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=4096x1716', '-frames:v', '1', wide])
  })

  it('links an exact 3840×2160 image without touching the original', async () => {
    const p = await service.create({ name: 'Up', durationSec: 30 })
    const orig = (await service.importImages(p.id, [samplePng])).imported[0]!
    const before = await fs.readFile(path.join(root, p.id, orig.relativePath))
    const res = await service.importUpscaled(p.id, orig.id, uhd, 'exact')
    const up = res.assets.find((a) => a.source === 'upscaled')!
    expect(up).toMatchObject({ width: 3840, height: 2160, upscaledOf: orig.id, upscaleStatus: 'done' })
    expect(up.relativePath.startsWith('images/upscaled/')).toBe(true)
    const linkedOrig = res.assets.find((a) => a.id === orig.id)!
    expect(linkedOrig).toMatchObject({ upscaleStatus: 'done', upscaledAssetId: up.id })
    expect(res.backgroundAssetId).toBe(orig.id) // never replaced automatically
    expect(await fs.readFile(path.join(root, p.id, orig.relativePath))).toEqual(before)
  })

  it('rejects a non-4K file in exact mode', async () => {
    const p = await service.create({ name: 'Up2', durationSec: 30 })
    const orig = (await service.importImages(p.id, [samplePng])).imported[0]!
    await expect(service.importUpscaled(p.id, orig.id, wide, 'exact')).rejects.toThrow('3840×2160')
  })

  it.each(['crop', 'fit'] as const)('conforms other sizes to exactly 3840×2160 with %s', async (mode) => {
    const p = await service.create({ name: `Up-${mode}`, durationSec: 30 })
    const orig = (await service.importImages(p.id, [samplePng])).imported[0]!
    const res = await service.importUpscaled(p.id, orig.id, wide, mode)
    const up = res.assets.find((a) => a.source === 'upscaled')!
    expect(up).toMatchObject({ width: 3840, height: 2160, format: 'png' })
    const out = execFileSync(ffprobe, ['-v', 'error', '-show_entries', 'stream=width,height,sample_aspect_ratio', '-of', 'csv=p=0', path.join(root, p.id, up.relativePath)])
      .toString()
      .trim()
    expect(out).toMatch(/^3840,2160/)
  })

  it('deleting the upscaled asset unlinks it and restores the pending status', async () => {
    const p = await service.create({ name: 'Up3', durationSec: 30 })
    const orig = (await service.importImages(p.id, [samplePng])).imported[0]!
    const withUp = await service.importUpscaled(p.id, orig.id, uhd, 'exact')
    const up = withUp.assets.find((a) => a.source === 'upscaled')!
    const res = await service.deleteAsset(p.id, up.id)
    expect(res.assets).toHaveLength(1)
    expect(res.assets[0]).toMatchObject({ id: orig.id, upscaleStatus: 'pending' })
    expect((res.assets[0] as { upscaledAssetId?: string }).upscaledAssetId).toBeUndefined()
    expect(trashed).toContain(path.join(root, p.id, up.relativePath))
  })

  it('stores generation metadata and a sidecar file for generated images', async () => {
    const p = await service.create({ name: 'Gen', durationSec: 30 })
    const generation = { provider: 'codex', prompt: 'cabin', runId: 'thread-1', generatedAt: new Date().toISOString(), variantIndex: 0 }
    const res = await service.addImages(p.id, [{ file: samplePng, source: 'generated', fileName: 'gen-1.png', generation }])
    const asset = res.imported[0]!
    expect(asset).toMatchObject({ source: 'generated', generation, relativePath: 'images/original/gen-1.png' })
    const meta = JSON.parse(await fs.readFile(path.join(root, p.id, 'images/original/gen-1.png.meta.json'), 'utf8'))
    expect(meta).toMatchObject({ prompt: 'cabin', runId: 'thread-1', assetId: asset.id })
  })
})

describe('video background analysis', () => {
  it('analyses videos imported before detection existed when the project is opened', async () => {
    const clip = path.join(root, 'old-fire.mp4')
    execFileSync(ffmpeg, [
      '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=24:d=3',
      '-vf', 'drawbox=x=120:y=110:w=80:h=40:color=0x1a1a1a:t=fill', '-pix_fmt', 'yuv420p', clip,
    ])
    const p = await service.create({ name: 'Legacy', durationSec: 30 })
    const imported = (await service.addVideos(p.id, [{ file: clip, source: 'import' }])).imported[0]!
    expect(imported.background).toBe('black')
    // Simulate a project saved by an older version: no analysis fields, no matte file.
    const file = path.join(root, p.id, PROJECT_FILE)
    const doc = JSON.parse(await fs.readFile(file, 'utf8'))
    await fs.rm(path.join(root, p.id, doc.assets[0].solidMatteRelativePath))
    delete doc.assets[0].background
    delete doc.assets[0].solidMatteRelativePath
    await fs.writeFile(file, JSON.stringify(doc))
    const opened = await service.ensureVideoBackgrounds(p.id)
    const video = opened.assets.find((a) => a.kind === 'video')!
    expect(video).toMatchObject({ background: 'black', solidMatteRelativePath: expect.stringMatching(/-matte\.png$/) })
    await expect(fs.access(path.join(root, p.id, (video as { solidMatteRelativePath: string }).solidMatteRelativePath))).resolves.toBeUndefined()
    // Already analysed → untouched on the next open.
    expect((await service.ensureVideoBackgrounds(p.id)).updatedAt).toBe(opened.updatedAt)
  })
})
