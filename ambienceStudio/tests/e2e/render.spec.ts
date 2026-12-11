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

async function inv<T>(channel: string, input?: unknown): Promise<T> {
  const res = await main.evaluate(
    ([c, i]) => (window.ambience.invoke as unknown as (c: string, i?: unknown) => Promise<{ ok: boolean; data: unknown; error?: unknown }>)(c, i),
    [channel, input] as const,
  )
  if (!res.ok) throw new Error(`${channel}: ${JSON.stringify(res.error)}`)
  return res.data as T
}

function probe(file: string): Record<string, string> {
  const out = execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-count_packets',
    '-show_entries', 'stream=codec_name,width,height,r_frame_rate,nb_read_packets:format=duration', '-of', 'default=nw=1', file,
  ]).toString()
  return Object.fromEntries(out.trim().split('\n').map((l) => l.split('=') as [string, string]))
}

test.beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ambience-render-'))
  app = await electron.launch({
    args: [path.resolve('out/main/index.js')],
    env: { ...process.env, AMBIENCE_USER_DATA: path.join(tmp, 'ud'), AMBIENCE_DATA_ROOT: path.join(tmp, 'data') },
  })
  main = await app.firstWindow()
})

test.afterAll(async () => {
  await app?.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

test('render del bucle maestro: fotogramas exactos, empalme sin corte y alargado sin recodificar', async () => {
  test.setTimeout(240_000)
  const bg = path.join(tmp, 'bg.png')
  const fire = path.join(tmp, 'fire.mp4')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360', '-frames:v', '1', bg])
  // 3 s "fire" on black at 24 fps: baked at import into a 2.29 s loop (55 frames).
  execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=24:d=3', '-f', 'lavfi', '-i', 'color=c=orange:s=30x30:r=24:d=3',
    '-filter_complex', "[0]drawbox=x=120:y=110:w=80:h=40:color=0x1a1a1a:t=fill[b];[b][1]overlay=x='20+t*60':y=30",
    '-pix_fmt', 'yuv420p', fire,
  ])
  const created = await inv<{ id: string; exportSettings: Record<string, unknown> }>('projects:create', { name: 'Render test', durationSec: 30 })
  await inv('assets:importImages', { projectId: created.id, filePaths: [bg] })
  const withVideo = await inv<{ imported: Array<{ id: string; seamlessLoop?: boolean }> }>('assets:importVideos', {
    projectId: created.id,
    filePaths: [fire],
  })
  const clip = withVideo.imported[0]!
  expect(clip.seamlessLoop).toBe(true)
  const base = { visible: true, locked: false, opacity: 1, maskInvert: false, transform: { x: 0.5, y: 0.6, width: 0.5, height: 0.5, rotation: 0 } }
  await inv('projects:update', {
    id: created.id,
    patch: {
      exportSettings: { ...created.exportSettings, resolution: { width: 320, height: 180 }, fps: 30, codec: 'h264', bitrateKbps: 2000, gopFrames: 60 },
      layers: [
        { ...base, id: crypto.randomUUID(), name: 'Lluvia', type: 'rain', blendMode: 'screen', seed: 7, params: {} },
        { ...base, id: crypto.randomUUID(), name: 'Fuego', type: 'video', blendMode: 'normal', seed: 9, params: { assetId: clip.id } },
      ],
    },
  })

  const job = await inv<JobState>('render:start', { projectId: created.id, targetSec: 150 })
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

  // Loop: whole clip repeats ≥ 60 s at 30 fps (55-frame clip at 24 fps → 2.2917 s → 27 repeats = 61.875 s).
  const loop = probe(loopFile!)
  expect(loop).toMatchObject({ codec_name: 'h264', width: '320', height: '180', r_frame_rate: '30/1' })
  const frames = Number(loop.nb_read_packets)
  expect(frames).toBeGreaterThanOrEqual(1800)
  expect(Number(loop.duration)).toBeCloseTo(frames / 30, 1)
  const seamLine = state.logs.find((l) => l.text.startsWith('Empalme del bucle'))!.text
  const [seam, typical] = [...seamLine.matchAll(/(\d+\.\d+)/g)].map((m) => Number(m[1]))
  expect(seam!).toBeLessThan(typical! * 2 + 1)

  // Long version: same stream repeated to 150 s without re-encoding.
  const long = probe(longFile!)
  expect(long).toMatchObject({ codec_name: 'h264', width: '320', height: '180' })
  expect(Math.abs(Number(long.duration) - 150)).toBeLessThan(1)
})

test('cancelar un render detiene FFmpeg y no deja archivos a medias', async () => {
  test.setTimeout(120_000)
  const created = await inv<{ id: string; exportSettings: Record<string, unknown> }>('projects:create', { name: 'Cancelar', durationSec: 30 })
  const bg = path.join(tmp, 'bg2.png')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360', '-frames:v', '1', bg])
  await inv('assets:importImages', { projectId: created.id, filePaths: [bg] })
  await inv('projects:update', {
    id: created.id,
    patch: { exportSettings: { ...created.exportSettings, resolution: { width: 1280, height: 720 }, fps: 30, codec: 'h264', bitrateKbps: 4000 } },
  })
  const job = await inv<JobState>('render:start', { projectId: created.id, targetSec: 0 })
  await expect.poll(async () => (await inv<JobState[]>('jobs:list')).find((j) => j.id === job.id)!.stage, { timeout: 60_000 }).toMatch(/^Fotograma/)
  await inv('jobs:cancel', { id: job.id })
  await expect.poll(async () => (await inv<JobState[]>('jobs:list')).find((j) => j.id === job.id)!.status, { timeout: 30_000 }).toBe('cancelled')
  const renders = path.join(tmp, 'data', 'projects', created.id, 'renders')
  expect((await fs.readdir(renders).catch(() => [])).filter((f) => f.endsWith('.mp4'))).toEqual([])
})
