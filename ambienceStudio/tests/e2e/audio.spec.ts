import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import type { JobState } from '../../src/shared/schemas/jobs'

let tmp: string
let app: ElectronApplication
let main: Page
let projectId: string
let bedId: string
let thunderId: string

async function inv<T>(channel: string, input?: unknown): Promise<T> {
  const res = await main.evaluate(
    ([c, i]) => (window.ambience.invoke as unknown as (c: string, i?: unknown) => Promise<{ ok: boolean; data: unknown; error?: unknown }>)(c, i),
    [channel, input] as const,
  )
  if (!res.ok) throw new Error(`${channel}: ${JSON.stringify(res.error)}`)
  return res.data as T
}

function probeAudio(file: string): Record<string, string> {
  const out = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name,channels,sample_rate,duration', '-of', 'default=nw=1', file]).toString()
  return Object.fromEntries(out.trim().split('\n').map((l) => l.split('=') as [string, string]))
}

function track(extra: Record<string, unknown>) {
  return {
    id: crypto.randomUUID(), name: 'Pista', type: 'ambient', assetId: '', assetIds: [], syncWith: '', distance: 0.3, volumeDb: -6, pan: 0,
    muted: false, solo: false, lowpassHz: 0, highpassHz: 0, offset: 0, variation: 0.25, seed: 7, ...extra,
  }
}

test.beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ambience-audio-'))
  const bg = path.join(tmp, 'bg.png')
  const bed = path.join(tmp, 'lluvia.wav')
  const thunder = path.join(tmp, 'trueno.wav')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360', '-frames:v', '1', bg])
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=8', '-af', 'volume=4', '-ac', '2', bed])
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anoisesrc=d=1.5:c=brown:a=0.5:r=48000', '-af', 'afade=t=out:st=0.2:d=1.3', thunder])
  app = await electron.launch({
    args: [path.resolve('out/main/index.js')],
    env: { ...process.env, AMBIENCE_USER_DATA: path.join(tmp, 'ud'), AMBIENCE_DATA_ROOT: path.join(tmp, 'data') },
  })
  main = await app.firstWindow()
  projectId = (await inv<{ id: string }>('projects:create', { name: 'Tormenta', durationSec: 30 })).id
  await inv('assets:importImages', { projectId, filePaths: [bg] })
  const res = await inv<{ imported: Array<{ id: string; name: string; loopRelativePath?: string; peaks: number[] }>; failed: unknown[] }>('assets:importAudio', {
    projectId,
    filePaths: [bed, thunder],
  })
  expect(res.failed).toEqual([])
  const [b, t] = res.imported
  expect(b!.loopRelativePath).toBeTruthy() // 8 s bed → baked loop
  expect(t!.loopRelativePath).toBeUndefined() // 1.5 s one-shot
  expect(Math.max(...b!.peaks)).toBeGreaterThan(0.3)
  bedId = b!.id
  thunderId = t!.id
})

test.afterAll(async () => {
  await app?.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

test('la vista previa reproduce las pistas con mute y panorama (motor de audio real, render offline)', async () => {
  const url = 'file://' + path.resolve('out/renderer/render.html')
  await app.evaluate(({ BrowserWindow }, url) => {
    void new BrowserWindow({ show: false, width: 200, height: 120, webPreferences: { sandbox: true, contextIsolation: true } }).loadURL(url)
  }, url)
  await expect.poll(() => app.windows().some((w) => w.url().endsWith('render.html'))).toBe(true)
  const render = app.windows().find((w) => w.url().endsWith('render.html'))!
  await render.waitForFunction(() => document.title === 'ready')
  const project = await inv<Record<string, unknown>>('projects:get', { id: projectId })
  const levels = (tracks: unknown[]) => render.evaluate(([p]) => window.harness.previewAudio(p, 2), [{ ...project, audioTracks: tracks }] as const)

  const [l, r] = await levels([track({ assetId: bedId, volumeDb: 0, variation: 0 })])
  expect(l!).toBeGreaterThan(0.3) // −6 dBFS sine ≈ 0.35 RMS
  expect(r!).toBeGreaterThan(0.3)
  expect(await levels([track({ assetId: bedId, muted: true })])).toEqual([0, 0])
  const [pl, pr] = await levels([track({ assetId: bedId, volumeDb: 0, variation: 0, pan: -1 })])
  expect(pl!).toBeGreaterThan(0.6) // both channels folded into the left
  expect(pr!).toBeLessThan(0.01)
  const [ql] = await levels([track({ assetId: bedId, volumeDb: 0, variation: 0, lowpassHz: 60 })])
  expect(ql!).toBeLessThan(l! * 0.5) // 220 Hz well above a 60 Hz low-pass
})

test('render: bucle con audio sin corte y vídeo largo con audio continuo de toda la duración', async () => {
  test.setTimeout(240_000)
  const created = await inv<{ exportSettings: Record<string, unknown> }>('projects:get', { id: projectId })
  const lightningId = crypto.randomUUID()
  await inv('projects:update', {
    id: projectId,
    patch: {
      exportSettings: { ...created.exportSettings, resolution: { width: 320, height: 180 }, fps: 30, codec: 'h264', bitrateKbps: 1000, gopFrames: 60 },
      layers: [
        {
          id: lightningId, name: 'Relámpagos', type: 'lightning', visible: true, locked: false, opacity: 1, blendMode: 'screen', seed: 3, maskInvert: false,
          transform: { x: 0.5, y: 0.5, width: 1, height: 1, rotation: 0 }, params: { interval: 6, probability: 1 },
        },
      ],
      audioTracks: [
        track({ name: 'Lluvia', assetId: bedId, offset: 2 }),
        track({ name: 'Truenos', type: 'thunder', assetIds: [thunderId], syncWith: lightningId, distance: 0.3 }),
      ],
    },
  })
  const job = await inv<JobState>('render:start', { projectId, targetSec: 150 })
  let state = job
  await expect
    .poll(
      async () => {
        state = (await inv<JobState[]>('jobs:list')).find((j) => j.id === job.id)!
        return state.status
      },
      { timeout: 220_000, intervals: [500] },
    )
    .not.toMatch(/queued|running/)
  expect(state.error ?? '').toBe('')
  expect(state.status).toBe('succeeded')
  const [loopFile, longFile] = state.resultFiles!
  expect(state.logs.some((l) => l.text.startsWith('Truenos «Truenos»'))).toBe(true)

  const loopAudio = probeAudio(loopFile!)
  expect(loopAudio).toMatchObject({ codec_name: 'aac', channels: '2', sample_rate: '48000' })
  expect(Number(loopAudio.duration)).toBeCloseTo(60, 0)

  // Seam of the loop's sound: decoded, the jump last → first sample is like any step inside it.
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', loopFile!, '-map', '0:a:0', '-ac', '1', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 })
  const s = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4)
  expect(s.length % 1024).toBe(0) // whole AAC frames: no padded silence at the end
  expect(s.length / 48000 - 60).toBeGreaterThanOrEqual(0)
  expect(s.length / 48000 - 60).toBeLessThan(0.022)
  const steps: number[] = []
  for (let i = 1; i < s.length; i++) steps.push(Math.abs(s[i]! - s[i - 1]!))
  steps.sort((a, b) => a - b)
  const p999 = steps[Math.floor(steps.length * 0.999)]!
  expect(Math.abs(s[0]! - s[s.length - 1]!)).toBeLessThan(p999 * 2)

  const longAudio = probeAudio(longFile!)
  expect(longAudio).toMatchObject({ codec_name: 'aac', channels: '2' })
  expect(Math.abs(Number(longAudio.duration) - 150)).toBeLessThan(0.5)
  // No leftovers of the render (video-only loop, mixes, thunder loops).
  const outDir = path.dirname(loopFile!)
  expect((await fs.readdir(outDir)).sort()).toEqual([path.basename(loopFile!), path.basename(longFile!)].sort())
})

test('el mezclador muestra las pistas con su forma de onda y edita con deshacer', async () => {
  await inv('projects:open', { id: projectId })
  await app.close()
  app = await electron.launch({
    args: [path.resolve('out/main/index.js')],
    env: { ...process.env, AMBIENCE_USER_DATA: path.join(tmp, 'ud'), AMBIENCE_DATA_ROOT: path.join(tmp, 'data') },
  })
  main = await app.firstWindow()
  await expect(main.getByTestId('editor-project-name')).toHaveText('Tormenta')
  const rows = main.getByTestId('audio-track')
  await expect(rows).toHaveCount(2)
  await expect(rows.first().getByTestId('waveform')).toBeVisible()
  await main.screenshot({ path: path.join(process.env.AUDIO_SHOT_DIR ?? tmp, 'mezclador.png') })

  // Mute from the mixer, then undo: both persist through the real autosave.
  await rows.first().getByRole('button', { name: 'Silenciar' }).click()
  await expect.poll(async () => (await inv<{ audioTracks: Array<{ muted: boolean }> }>('projects:get', { id: projectId })).audioTracks[0]!.muted, { timeout: 5000 }).toBe(true)
  await main.keyboard.press('Meta+z')
  await expect.poll(async () => (await inv<{ audioTracks: Array<{ muted: boolean }> }>('projects:get', { id: projectId })).audioTracks[0]!.muted, { timeout: 5000 }).toBe(false)

  // Selecting a track opens its inspector.
  await rows.nth(1).click()
  await expect(main.getByText('Pista · Truenos')).toBeVisible()
})

test('un vídeo con sonido suena solo, sincronizado, y se quita con un clic', async () => {
  test.setTimeout(180_000)
  const clip = path.join(tmp, 'fuego-con-sonido.mp4')
  execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=6',
    '-af', 'volume=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip,
  ])
  const res = await inv<{ imported: Array<{ id: string; audioRelativePath?: string; seamlessLoop?: boolean }> }>('assets:importVideos', { projectId, filePaths: [clip] })
  const video = res.imported[0]!
  expect(video.seamlessLoop).toBe(true)
  expect(video.audioRelativePath).toMatch(/-sonido\.flac$/)

  const layerId = crypto.randomUUID()
  const fireLayer = (params: Record<string, unknown> = {}) => ({
    id: layerId, name: 'Fuego', type: 'video', visible: true, locked: false, opacity: 1, blendMode: 'normal', seed: 9, maskInvert: false,
    transform: { x: 0.5, y: 0.5, width: 0.5, height: 0.5, rotation: 0 }, params: { assetId: video.id, ...params },
  })
  await inv('projects:update', { id: projectId, patch: { layers: [fireLayer()], audioTracks: [] } })

  // The mixer lists it without doing anything (reopen: the project was changed behind the editor's back).
  await inv('projects:open', { id: projectId })
  await app.close()
  app = await electron.launch({
    args: [path.resolve('out/main/index.js')],
    env: { ...process.env, AMBIENCE_USER_DATA: path.join(tmp, 'ud'), AMBIENCE_DATA_ROOT: path.join(tmp, 'data') },
  })
  main = await app.firstWindow()
  await expect(main.getByTestId('editor-project-name')).toHaveText('Tormenta')
  await expect(main.getByTestId('clip-sound')).toHaveCount(1)
  await expect(main.getByTestId('clip-sound')).toContainText('Fuego')

  // Preview mix (real AudioEngine): it sounds, and «Silenciar sonido» removes it.
  const url = 'file://' + path.resolve('out/renderer/render.html')
  await app.evaluate(({ BrowserWindow }, url) => {
    void new BrowserWindow({ show: false, width: 200, height: 120, webPreferences: { sandbox: true, contextIsolation: true } }).loadURL(url)
  }, url)
  await expect.poll(() => app.windows().some((w) => w.url().endsWith('render.html'))).toBe(true)
  const render = app.windows().find((w) => w.url().endsWith('render.html'))!
  await render.waitForFunction(() => document.title === 'ready')
  const project = await inv<Record<string, unknown>>('projects:get', { id: projectId })
  const level = (params: Record<string, unknown>) => render.evaluate(([p]) => window.harness.previewAudio(p, 2), [{ ...project, layers: [fireLayer(params)] }] as const)
  // (A pure test tone partly cancels in the loop's cross-fade, where these 2 s fall; real crackle does not.)
  expect((await level({}))[0]!).toBeGreaterThan(0.1)
  expect(await level({ soundMuted: true })).toEqual([0, 0])

  // Render: the master loop carries the clip's sound.
  const job = await inv<JobState>('render:start', { projectId, targetSec: 0 })
  let state = job
  await expect
    .poll(async () => (state = (await inv<JobState[]>('jobs:list')).find((j) => j.id === job.id)!).status, { timeout: 150_000, intervals: [500] })
    .not.toMatch(/queued|running/)
  expect(state.error ?? '').toBe('')
  expect(state.logs.some((l) => l.text.includes('sonido de «Fuego»'))).toBe(true)
  expect(probeAudio(state.resultFiles![0]!)).toMatchObject({ codec_name: 'aac', channels: '2' })
})
