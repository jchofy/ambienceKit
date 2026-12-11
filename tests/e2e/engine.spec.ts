import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'

let tmp: string
let app: ElectronApplication
let main: Page
let render: Page
let project: Record<string, unknown>

const W = 640
const H = 360

function layer(id: string, type: string, params: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  return {
    id,
    name: id,
    type,
    visible: true,
    locked: false,
    opacity: 1,
    blendMode: 'screen',
    transform: { x: 0.5, y: 0.5, width: 1, height: 1, rotation: 0 },
    maskInvert: false,
    seed: 42,
    params,
    ...extra,
  }
}

async function load(layers: unknown[], extra: Record<string, unknown> = {}) {
  await render.evaluate((p) => window.harness.load(p), { ...project, layers, ...extra })
}
async function frameHash(t: number, loop = 0): Promise<string> {
  await render.evaluate(([t, loop]) => window.harness.renderAt(t, { loop }), [t, loop] as const)
  return render.evaluate(() => window.harness.hash())
}
async function avg(t: number, rect: [number, number, number, number]) {
  await render.evaluate((t) => window.harness.renderAt(t), t)
  return render.evaluate((r) => window.harness.average(...r), rect)
}

test.beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ambience-engine-'))
  const bg = path.join(tmp, 'bg.png')
  const clip = path.join(tmp, 'clip.mp4')
  const fire = path.join(tmp, 'fire.mp4')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720', '-frames:v', '1', bg])
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30', '-t', '2', '-pix_fmt', 'yuv420p', clip])
  // Fire element on black: a steady dark "log" block (with a darker hole) and a moving orange "flame".
  execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=24:d=3',
    '-f', 'lavfi', '-i', 'color=c=orange:s=30x30:r=24:d=3',
    '-filter_complex',
    "[0]drawbox=x=120:y=110:w=80:h=40:color=0x1a1a1a:t=fill,drawbox=x=140:y=122:w=40:h=16:color=black:t=fill[b];[b][1]overlay=x='20+t*60':y=30",
    '-pix_fmt', 'yuv420p', fire,
  ])
  app = await electron.launch({
    args: [path.resolve('out/main/index.js')],
    env: { ...process.env, AMBIENCE_USER_DATA: path.join(tmp, 'ud'), AMBIENCE_DATA_ROOT: path.join(tmp, 'data') },
  })
  main = await app.firstWindow()
  const inv = (c: string, i?: unknown) =>
    main.evaluate(([c, i]) => (window.ambience.invoke as unknown as (c: string, i?: unknown) => Promise<{ data: unknown }>)(c, i), [c, i] as const)
  const created = (await inv('projects:create', { name: 'Engine', durationSec: 10 })).data as { id: string }
  await inv('assets:importImages', { projectId: created.id, filePaths: [bg] })
  await inv('assets:importVideos', { projectId: created.id, filePaths: [clip, fire] })
  project = (await inv('projects:get', { id: created.id })).data as Record<string, unknown>

  const url = 'file://' + path.resolve('out/renderer/render.html')
  await app.evaluate(({ BrowserWindow }, url) => {
    const w = new BrowserWindow({ show: false, width: 200, height: 120, webPreferences: { sandbox: true, contextIsolation: true } })
    void w.loadURL(url)
  }, url)
  await expect.poll(() => app.windows().some((w) => w.url().endsWith('render.html'))).toBe(true)
  render = app.windows().find((w) => w.url().endsWith('render.html'))!
  await render.waitForFunction(() => document.title === 'ready')
  await render.evaluate(([w, h]) => window.harness.init(w, h), [W, H] as const)
})

test.afterAll(async () => {
  await app?.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

test('renderAt es determinista: mismo t → mismos píxeles, distinto t → distintos', async () => {
  await load([layer('rain', 'rain'), layer('fire', 'fire', {}, { transform: { x: 0.5, y: 0.6, width: 0.3, height: 0.4, rotation: 0 } }), layer('glass', 'glassRain', {}, { blendMode: 'normal' })])
  const a = await frameHash(1.234)
  await frameHash(7.5)
  const b = await frameHash(1.234)
  const c = await frameHash(1.3)
  expect(a).toBe(b)
  expect(a).not.toBe(c)
})

test('los efectos de partículas cierran el bucle exactamente (t=0 ≡ t=duración)', async () => {
  for (const type of ['rain', 'snow', 'glassRain', 'lightning']) {
    await load([layer(type, type, type === 'lightning' ? { interval: 3, probability: 1 } : {}, { blendMode: type === 'glassRain' ? 'normal' : 'screen' })])
    const start = await frameHash(0.4, 10)
    const end = await frameHash(10.4, 10)
    expect(end, `${type} debe repetirse con periodo 10 s`).toBe(start)
  }
  // Candle flame: loop-periodic noise, so it also repeats exactly (and keeps moving within the loop).
  await load([layer('candle', 'candle', {}, { transform: { x: 0.5, y: 0.5, width: 0.08, height: 0.5, rotation: 0 } })])
  const start = await frameHash(0.4, 10)
  expect(await frameHash(10.4, 10), 'candle debe repetirse con periodo 10 s').toBe(start)
  expect(await frameHash(5.4, 10)).not.toBe(start)
})

test('una máscara limita el efecto a su zona y no toca el resto', async () => {
  const mask = { id: 'm1', name: 'm', feather: 0, invert: false, shapes: [{ type: 'rect', op: 'add', x: 0, y: 0, w: 0.5, h: 1 }] }
  await load([])
  const baseRight = await avg(1, [0.6, 0.1, 0.3, 0.8])
  const baseLeft = await avg(1, [0.1, 0.1, 0.3, 0.8])
  await load([layer('c', 'colorAdjust', { exposure: -2 }, { blendMode: 'normal', maskId: 'm1' })], { masks: [mask] })
  const right = await avg(1, [0.6, 0.1, 0.3, 0.8])
  const left = await avg(1, [0.1, 0.1, 0.3, 0.8])
  expect(right).toEqual(baseRight)
  expect(left[0]!).toBeLessThan(baseLeft[0]! * 0.5)
})

test('la capa de vídeo se renderiza en el fotograma exacto pedido', async () => {
  const videoId = (project.assets as Array<{ id: string; kind: string; background?: string }>).find((a) => a.kind === 'video' && a.background !== 'black')!.id
  await load([layer('v', 'video', { assetId: videoId, playbackRate: 1, offset: 0, loopFade: 0 }, { blendMode: 'normal', transform: { x: 0.5, y: 0.5, width: 0.5, height: 0.5, rotation: 0 } })], {
    backgroundAssetId: undefined,
  })
  const centre = await avg(0.5, [0.3, 0.3, 0.4, 0.4])
  expect(centre.reduce((a: number, b: number) => a + b, 0)).toBeGreaterThan(30) // video content visible over black
  const h05 = await frameHash(0.5)
  const v05 = await render.evaluate(() => window.harness.videos())
  const h15 = await frameHash(1.5)
  const v15 = await render.evaluate(() => window.harness.videos())
  expect(v05[0]!.currentTime).toBeCloseTo(0.5, 2)
  expect(v15[0]!.currentTime).toBeCloseTo(1.5, 2)
  expect(await frameHash(0.5)).toBe(h05)
  expect(h15).not.toBe(h05)
})

test('el bucle de vídeo con fundido se repite sin corte', async () => {
  const videoId = (project.assets as Array<{ id: string; kind: string; background?: string }>).find((a) => a.kind === 'video' && a.background !== 'black')!.id
  // 2 s clip, 0.5 s fade → period 1.5 s
  await load([layer('v', 'video', { assetId: videoId, playbackRate: 1, offset: 0, loopFade: 0.5 }, { blendMode: 'normal' })], {
    backgroundAssetId: undefined,
  })
  expect(await frameHash(0.2)).toBe(await frameHash(1.7))
  expect(await frameHash(0.9)).toBe(await frameHash(2.4))
  // At the seam the image is continuous: the frame just after the wrap matches the clip time just before it.
  const before = await avg(1.49, [0.1, 0.1, 0.8, 0.8])
  const after = await avg(1.5, [0.1, 0.1, 0.8, 0.8])
  const diff = before.reduce((acc: number, v: number, i: number) => acc + Math.abs(v - after[i]!), 0)
  expect(diff).toBeLessThan(6)
})

test('un clip de fuego sobre negro se compone sobre cualquier fondo: troncos opacos, resto intacto', async () => {
  const assets = project.assets as Array<{ id: string; kind: string; background?: string; solidMatteRelativePath?: string }>
  const fire = assets.find((a) => a.kind === 'video' && a.background === 'black')!
  expect(fire.solidMatteRelativePath).toMatch(/-matte\.png$/)
  expect(assets.find((a) => a.kind === 'video' && a !== fire)!.background).toBe('other')
  const logs: [number, number, number, number] = [0.385, 0.64, 0.03, 0.15]
  const hole: [number, number, number, number] = [0.47, 0.71, 0.06, 0.05]
  const empty: [number, number, number, number] = [0.05, 0.85, 0.1, 0.1]
  await load([])
  const bgLogs = await avg(1, logs)
  const bgEmpty = await avg(1, empty)
  // Even with "Trama" selected, a keyed fire clip composites with its own alpha.
  await load([layer('f', 'video', { assetId: fire.id, playbackRate: 1, offset: 0, loopFade: 0 })])
  const sum = (c: number[]) => c.reduce((a, b) => a + b, 0)
  const outLogs = await avg(1, logs)
  expect(sum(bgLogs)).toBeGreaterThan(150) // the colourful backdrop is bright there
  expect(sum(outLogs)).toBeLessThan(110) // dark log covers it (screen would only brighten it)
  expect(sum(await avg(1, hole))).toBeLessThan(60) // charred hole inside the pile is opaque too
  const outEmpty = await avg(1, empty)
  expect(outEmpty.reduce((a: number, v: number, i: number) => a + Math.abs(v - bgEmpty[i]!), 0)).toBeLessThan(6)
  // "Oscurecer madera" darkens only the solid part (logs); the backdrop elsewhere is untouched.
  await load([layer('f', 'video', { assetId: fire.id, playbackRate: 1, offset: 0, loopFade: 0, woodDarken: 1 })])
  expect(sum(await avg(1, logs))).toBeLessThan(sum(outLogs) * 0.5)
  const darkEmpty = await avg(1, empty)
  expect(darkEmpty.reduce((a: number, v: number, i: number) => a + Math.abs(v - bgEmpty[i]!), 0)).toBeLessThan(6)
})
