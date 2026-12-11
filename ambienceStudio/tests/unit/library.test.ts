import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { LibraryService } from '../../src/main/services/library'
import { countVideoFrames } from '../../src/main/services/media'
import { findExecutable } from '../../src/main/services/tools'

let tmp: string
let root: string
let ffprobe: string
let ffmpeg: string
let files: Record<'png' | 'wav' | 'mp4' | 'longMp4' | 'txt', string>
let lib: LibraryService

beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ambience-lib-'))
  ffmpeg = (await findExecutable('ffmpeg', ''))!
  ffprobe = (await findExecutable('ffprobe', ''))!
  files = {
    png: path.join(tmp, 'texture.png'),
    wav: path.join(tmp, 'rain loop.wav'),
    mp4: path.join(tmp, 'fire.mp4'),
    longMp4: path.join(tmp, 'fire long.mp4'),
    txt: path.join(tmp, 'notes.wav'),
  }
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360', '-frames:v', '1', files.png])
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'anoisesrc=d=2:c=pink:r=48000', '-ac', '2', files.wav])
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30', '-t', '1', '-pix_fmt', 'yuv420p', files.mp4])
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24', '-t', '6', '-pix_fmt', 'yuv420p', files.longMp4])
  await fs.writeFile(files.txt, 'not audio')
})

afterAll(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmp, 'root-'))
  lib = new LibraryService({
    libraryDir: () => root,
    ffprobePath: async () => ffprobe,
    ffmpegPath: async () => ffmpeg,
    trash: (p) => fs.rm(p),
  })
})

describe('LibraryService', () => {
  it('starts with the default sound and music categories', async () => {
    const index = await lib.get()
    expect(index.categories.sound).toContain('Lluvia')
    expect(index.categories.sound).toContain('Ruido marrón')
    expect(index.categories.music).toContain('Música Lo-Fi')
  })

  it('imports sounds with probed metadata into the right folder', async () => {
    const res = await lib.import('sound', [files.wav], 'Lluvia')
    expect(res.failed).toEqual([])
    const item = res.imported[0]!
    expect(item).toMatchObject({ kind: 'sound', category: 'Lluvia', relativePath: 'sounds/rain-loop.wav', synthetic: false })
    expect(item.media).toMatchObject({ sampleRate: 48000, channels: 2 })
    expect(item.media.durationSec).toBeCloseTo(2, 1)
    expect(item.license.commercialUse).toBe('unknown')
    expect((await lib.get()).items).toHaveLength(1)
  })

  it('bakes imported videos into seamless loops and leaves the source untouched', async () => {
    const before = await fs.stat(files.longMp4)
    const item = (await lib.import('video', [files.longMp4])).imported[0]!
    // 144 frames at 24 fps: drop 6 at the end, dissolve 34 (a quarter) into the head → 104 frames.
    expect(item.media).toMatchObject({ seamlessLoop: true, fps: 24, width: 320, height: 180 })
    expect(await countVideoFrames(ffprobe, path.join(root, item.relativePath))).toBe(104)
    expect(item.relativePath).toBe('videos/fire-long.mp4')
    expect((await fs.stat(files.longMp4)).mtimeMs).toBe(before.mtimeMs)
  })

  it('imports videos and textures and validates content against the kind', async () => {
    expect((await lib.import('video', [files.mp4])).imported[0]!.media).toMatchObject({ width: 320, height: 180, fps: 30 })
    expect((await lib.import('texture', [files.png])).imported[0]!.media).toMatchObject({ width: 640, height: 360 })
    const bad = await lib.import('sound', [files.txt, files.png])
    expect(bad.imported).toEqual([])
    expect(bad.failed).toHaveLength(2)
  })

  it('updates tags, favourites, categories and license metadata', async () => {
    const item = (await lib.import('sound', [files.wav])).imported[0]!
    const updated = await lib.update(item.id, {
      tags: ['lluvia', ' suave ', 'lluvia'],
      favorite: true,
      category: 'Mi categoría',
      license: { license: 'CC0', author: 'Ana', source: 'Freesound', url: 'https://example.com', commercialUse: 'allowed', notes: '' },
    })
    expect(updated.tags).toEqual(['lluvia', 'suave'])
    const index = await lib.get()
    expect(index.items[0]).toMatchObject({ favorite: true, category: 'Mi categoría', license: { license: 'CC0', commercialUse: 'allowed' } })
    expect(index.categories.sound).toContain('Mi categoría')
  })

  it('removing a category uncategorises its items; deleting removes file and entry', async () => {
    const item = (await lib.import('sound', [files.wav], 'Lluvia')).imported[0]!
    await lib.removeCategory('sound', 'Lluvia')
    expect((await lib.getItem(item.id)).category).toBe('')
    await lib.delete(item.id)
    expect((await lib.get()).items).toEqual([])
    await expect(fs.access(path.join(root, item.relativePath))).rejects.toThrow()
  })

  it('attaches a license file inside library/licenses', async () => {
    const item = (await lib.import('sound', [files.wav])).imported[0]!
    const lic = path.join(tmp, 'LICENSE.txt')
    await fs.writeFile(lic, 'CC0')
    const updated = await lib.attachLicenseFile(item.id, lic)
    expect(updated.license.licenseFile?.startsWith('licenses/')).toBe(true)
    await fs.access(path.join(root, updated.license.licenseFile!))
  })
})

describe('recursos incluidos con la app', () => {
  it('se añaden una vez, reconocen la copia que ya tienes y no vuelven si los borras', async () => {
    const { createHash } = await import('node:crypto')
    const builtin = path.join(tmp, `builtin-${Date.now()}`)
    await fs.mkdir(path.join(builtin, 'videos'), { recursive: true })
    await fs.copyFile(files.longMp4, path.join(builtin, 'videos', 'fuego.mp4'))
    await fs.copyFile(files.wav, path.join(builtin, 'videos', 'fuego-sonido.flac'))
    const sha = createHash('sha256').update(await fs.readFile(files.longMp4)).digest('hex')
    const license = { license: 'Generado con IA', author: '', source: 'Veo', url: '', commercialUse: 'unknown', notes: '' }
    await fs.writeFile(
      path.join(builtin, 'builtin.json'),
      JSON.stringify({
        items: [
          { builtinId: 'fuego-a', kind: 'video', name: 'Fuego A', category: 'Fuego', relativePath: 'videos/fuego.mp4', sha256: sha, license,
            media: { width: 320, height: 180, fps: 24, durationSec: 6, seamlessLoop: true, audioRelativePath: 'videos/fuego-sonido.flac' } },
        ],
      }),
    )
    const withBuiltins = new LibraryService({
      libraryDir: () => root, ffprobePath: async () => ffprobe, ffmpegPath: async () => ffmpeg, trash: (p) => fs.rm(p), builtinDir: () => builtin,
    })
    expect(await withBuiltins.seedBuiltins()).toBe(1)
    expect(await withBuiltins.seedBuiltins()).toBe(0) // idempotent
    const index = await withBuiltins.get()
    const item = index.items.find((i) => i.builtinId === 'fuego-a')!
    expect(item).toMatchObject({ name: 'Fuego A', category: 'Fuego', kind: 'video' })
    expect(withBuiltins.itemAudioFile(item)).toBeTruthy()
    expect(index.categories.video).toContain('Fuego')

    // Deleted by the user → stays deleted.
    await withBuiltins.delete(item.id)
    expect(await withBuiltins.seedBuiltins()).toBe(0)
    expect((await withBuiltins.get()).items).toHaveLength(0)

    // A library that already has the same file (imported before) is only tagged, never duplicated.
    const root2 = await fs.mkdtemp(path.join(tmp, 'root2-'))
    const other = new LibraryService({
      libraryDir: () => root2, ffprobePath: async () => ffprobe, ffmpegPath: async () => ffmpeg, trash: (p) => fs.rm(p), builtinDir: () => builtin,
    })
    await fs.mkdir(path.join(root2, 'videos'))
    await fs.copyFile(files.longMp4, path.join(root2, 'videos', 'mi-fuego.mp4'))
    await fs.writeFile(
      path.join(root2, 'index.json'),
      JSON.stringify({
        schemaVersion: 1, categories: {},
        items: [{ id: 'mine', kind: 'video', name: 'Mi fuego', relativePath: 'videos/mi-fuego.mp4', originalFileName: 'x.mp4', sizeBytes: 1, importedAt: '', license }],
      }),
    )
    expect(await other.seedBuiltins()).toBe(0)
    const idx2 = await other.get()
    expect(idx2.items).toHaveLength(1)
    expect(idx2.items[0]!.builtinId).toBe('fuego-a')
  })
})

describe('resources/library del repositorio', () => {
  it('el manifiesto es válido y cada archivo existe con su huella', async () => {
    const { createHash } = await import('node:crypto')
    const { builtinManifestSchema } = await import('../../src/shared/schemas/library')
    const dir = path.resolve('resources/library')
    const manifest = builtinManifestSchema.parse(JSON.parse(await fs.readFile(path.join(dir, 'builtin.json'), 'utf8')))
    expect(manifest.items.length).toBeGreaterThan(0)
    expect(new Set(manifest.items.map((i) => i.builtinId)).size).toBe(manifest.items.length)
    for (const item of manifest.items) {
      const sha = createHash('sha256').update(await fs.readFile(path.join(dir, item.relativePath))).digest('hex')
      expect(sha, item.name).toBe(item.sha256)
      if (item.media.audioRelativePath) await fs.access(path.join(dir, item.media.audioRelativePath))
    }
  })
})
