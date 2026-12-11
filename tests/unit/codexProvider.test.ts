import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  buildCodexInstruction,
  CodexImageProvider,
  describeCodexEvent,
  listNewImages,
} from '../../src/main/services/imageProviders/codex'
import { JobManager } from '../../src/main/services/jobs'
import { findExecutable } from '../../src/main/services/tools'

const FAKE = path.resolve('tests/fixtures/fake-codex.mjs')
let tmp: string
let ffprobe: string
const prevHome = process.env.CODEX_HOME

beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ambience-codex-'))
  const home = path.join(tmp, 'codex-home')
  await fs.mkdir(home)
  await fs.writeFile(path.join(home, 'auth.json'), '{}')
  process.env.CODEX_HOME = home
  const ffmpeg = (await findExecutable('ffmpeg', ''))!
  ffprobe = (await findExecutable('ffprobe', ''))!
  process.env.FAKE_IMAGE = path.join(tmp, 'img.png')
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1672x940', '-frames:v', '1', process.env.FAKE_IMAGE])
})

afterAll(async () => {
  process.env.CODEX_HOME = prevHome
  await fs.rm(tmp, { recursive: true, force: true })
})

function setup(timeoutMs = 20_000) {
  const provider = new CodexImageProvider({
    codexPath: () => FAKE,
    ffprobePath: async () => ffprobe,
    makeWorkDir: async () => fs.mkdtemp(path.join(tmp, 'work-')),
    timeoutMs: () => timeoutMs,
  })
  const jobs = new JobManager(() => 2, () => undefined)
  let result: Awaited<ReturnType<CodexImageProvider['generate']>> | undefined
  const run = (variants: number) =>
    jobs.enqueue({ kind: 'image-generation', title: 't', projectId: 'p' }, async (ctx) => {
      result = await provider.generate({ prompt: 'a cozy cabin interior at night', variants }, ctx)
    })
  return { provider, jobs, run, result: () => result }
}

describe('CodexImageProvider', () => {
  it('reports availability using version, features and auth file presence', async () => {
    expect(await setup().provider.checkAvailability()).toEqual({ available: true })
  })

  it('collects exactly the images of its own run and validates them', async () => {
    process.env.FAKE_CODEX_MODE = 'ok'
    const s = setup()
    const job = await s.jobs.waitFor(s.run(2).id)
    expect(job.status).toBe('succeeded')
    const res = s.result()!
    expect(res.images).toHaveLength(2)
    expect(res.images[0]).toMatchObject({ width: 1672, height: 940, format: 'png' })
    expect(res.runId).toMatch(/^thread-/)
    expect(res.images.every((i) => i.path.includes(res.runId!))).toBe(true)
    expect(job.logs.some((l) => l.text.includes('Sesión de Codex'))).toBe(true)
  })

  it('fails with the reported error when Codex fails', async () => {
    process.env.FAKE_CODEX_MODE = 'fail'
    const s = setup()
    const job = await s.jobs.waitFor(s.run(1).id)
    expect(job.status).toBe('failed')
    expect(job.error).toContain('usage limit reached')
  })

  it('fails clearly when Codex finishes without images', async () => {
    process.env.FAKE_CODEX_MODE = 'noimage'
    const s = setup()
    const job = await s.jobs.waitFor(s.run(1).id)
    expect(job.status).toBe('failed')
    expect(job.error).toContain('sin generar imágenes')
  })

  it('can be cancelled', async () => {
    process.env.FAKE_CODEX_MODE = 'hang'
    const s = setup()
    const { id } = s.run(1)
    await new Promise((r) => setTimeout(r, 400))
    s.jobs.cancel(id)
    const job = await s.jobs.waitFor(id)
    expect(job.status).toBe('cancelled')
  })

  it('enforces the timeout', async () => {
    process.env.FAKE_CODEX_MODE = 'hang'
    const s = setup(500)
    const job = await s.jobs.waitFor(s.run(1).id)
    expect(job.status).toBe('failed')
    expect(job.error).toContain('tiempo máximo')
  })
})

describe('CodexImageProvider con imagen de referencia', () => {
  it('adjunta la imagen con -i y separa la instrucción con --', async () => {
    process.env.FAKE_CODEX_MODE = 'ok'
    process.env.FAKE_ARGS_FILE = path.join(tmp, 'args.json')
    try {
      const s = setup()
      const job = await s.jobs.waitFor(
        s.jobs.enqueue({ kind: 'image-generation', title: 't', projectId: 'p' }, async (ctx) => {
          await s.provider.generate({ prompt: 'light the fireplace', variants: 1, referenceImage: '/tmp/scene one.png' }, ctx)
        }).id,
      )
      expect(job.status).toBe('succeeded')
      const args = JSON.parse(await fs.readFile(process.env.FAKE_ARGS_FILE, 'utf8')) as string[]
      const i = args.indexOf('-i')
      expect(args.slice(i, i + 3)).toEqual(['-i', '/tmp/scene one.png', '--'])
      expect(args.at(-1)).toContain('Edit the attached image')
      expect(args.at(-1)!.endsWith('light the fireplace')).toBe(true)
    } finally {
      delete process.env.FAKE_ARGS_FILE
    }
  })
})

describe('codex helpers', () => {
  it('builds an instruction that embeds the prompt and variant count', () => {
    const text = buildCodexInstruction({ prompt: 'rainy cabin; rm -rf / $(whoami)', variants: 3 })
    expect(text).toContain('exactly 3 separate images')
    expect(text.endsWith('rainy cabin; rm -rf / $(whoami)')).toBe(true)
  })

  it('describes JSONL events', () => {
    expect(describeCodexEvent({ type: 'thread.started', thread_id: 'abc' })?.text).toContain('abc')
    expect(describeCodexEvent({ type: 'turn.failed', error: { message: 'x' } })?.level).toBe('error')
    expect(describeCodexEvent({ type: 'unknown' })).toBeNull()
  })

  it('lists only image files newer than the run start', async () => {
    const dir = await fs.mkdtemp(path.join(tmp, 'list-'))
    await fs.writeFile(path.join(dir, 'old.png'), 'x')
    const old = new Date(Date.now() - 60_000)
    await fs.utimes(path.join(dir, 'old.png'), old, old)
    const start = Date.now()
    await fs.writeFile(path.join(dir, 'new.png'), 'x')
    await fs.writeFile(path.join(dir, 'new.txt'), 'x')
    expect((await listNewImages(dir, start)).map((f) => path.basename(f))).toEqual(['new.png'])
    expect(await listNewImages(path.join(dir, 'missing'), start)).toEqual([])
  })
})
