import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'

let tmp: string

async function launch(): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: [path.resolve('out/main/index.js')],
    env: {
      ...process.env,
      AMBIENCE_USER_DATA: path.join(tmp, 'userData'),
      AMBIENCE_DATA_ROOT: path.join(tmp, 'data'),
    },
  })
  const page = await app.firstWindow()
  return { app, page }
}

test.beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ambience-e2e-'))
})

test.afterAll(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

test('crear proyecto, importar imagen, autoguardado y recuperación', async () => {
  const image = path.join(tmp, 'cabin.png')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080', '-frames:v', '1', image])

  let { app, page } = await launch()
  await expect(page.getByText('Aún no hay proyectos')).toBeVisible()

  await page.getByRole('button', { name: 'Nuevo proyecto' }).click()
  await page.getByLabel('Nombre').fill('Rainy Cabin')
  await page.getByRole('button', { name: 'Crear proyecto' }).click()
  await expect(page.getByTestId('editor-project-name')).toHaveText('Rainy Cabin')

  // Import through the real IPC path (same call drag & drop uses).
  const projectId = await page.evaluate(async () => {
    const id = await window.ambience.invoke('projects:lastOpened')
    return id.ok ? id.data : null
  })
  expect(projectId).toBeTruthy()
  const result = await page.evaluate(
    async ([id, file]) => window.ambience.invoke('assets:importImages', { projectId: id, filePaths: [file] }),
    [projectId as string, image] as const,
  )
  expect(result.ok).toBe(true)

  // IPC rejects invalid input and path traversal.
  const bad = await page.evaluate(async () => window.ambience.invoke('projects:open', { id: '../../etc' }))
  expect(bad.ok).toBe(false)

  // Edit a property through the inspector and wait for autosave.
  const seed = page.locator('#insp-seed')
  await seed.fill('12345')
  await seed.press('Enter')
  await expect(page.getByTestId('save-state')).toHaveText(/Guardado/, { timeout: 5000 })

  await app.close()

  // Relaunch: the last project reopens with the saved state and imported image.
  ;({ app, page } = await launch())
  await expect(page.getByTestId('editor-project-name')).toHaveText('Rainy Cabin')
  await expect(page.locator('#insp-seed')).toHaveValue('12345')
  await expect(page.getByTestId('asset-resolution')).toHaveText('1920×1080')
  await expect(page.getByTestId('stage-background')).toBeVisible()
  const loaded = await page.getByTestId('stage-background').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)
  expect(loaded).toBe(1920)

  // Back to the dashboard: the card shows up with its thumbnail.
  await page.getByRole('button', { name: 'Volver a proyectos' }).click()
  await expect(page.getByTestId('project-card')).toHaveCount(1)
  await expect(page.getByTestId('project-card').locator('img')).toBeVisible()
  await app.close()
})

test('escalado 4K vinculado y biblioteca a través del IPC real', async () => {
  const src = path.join(tmp, 'small.png')
  const uhd = path.join(tmp, 'big.png')
  const odd = path.join(tmp, 'odd.png')
  const wav = path.join(tmp, 'rain.wav')
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1672x940', '-frames:v', '1', src])
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=3840x2160', '-frames:v', '1', uhd])
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=3000x2000', '-frames:v', '1', odd])
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anoisesrc=d=1:c=brown:r=48000', '-ac', '2', wav])

  const { app, page } = await launch()
  const inv = (channel: string, input?: unknown) =>
    page.evaluate(([c, i]) => (window.ambience.invoke as (c: string, i?: unknown) => Promise<unknown>)(c, i), [channel, input] as const) as Promise<{
      ok: boolean
      data: never
      error?: string
    }>

  const created = await inv('projects:create', { name: 'Upscale', durationSec: 10 })
  const pid = (created.data as { id: string }).id
  const imported = await inv('assets:importImages', { projectId: pid, filePaths: [src] })
  const orig = (imported.data as { imported: Array<{ id: string }> }).imported[0]!

  const exact = await inv('assets:importUpscaled', { projectId: pid, originalAssetId: orig.id, filePath: uhd, mode: 'exact' })
  expect(exact.ok).toBe(true)
  const wrong = await inv('assets:importUpscaled', { projectId: pid, originalAssetId: orig.id, filePath: odd, mode: 'exact' })
  expect(wrong.ok).toBe(false)
  const cropped = await inv('assets:importUpscaled', { projectId: pid, originalAssetId: orig.id, filePath: odd, mode: 'crop' })
  expect(cropped.ok).toBe(true)
  const assets = (cropped.data as { assets: Array<{ source: string; width: number; height: number }> }).assets
  expect(assets.filter((a) => a.source === 'upscaled').every((a) => a.width === 3840 && a.height === 2160)).toBe(true)

  const lib = await inv('library:import', { kind: 'sound', category: 'Lluvia', filePaths: [wav] })
  expect(lib.ok).toBe(true)
  const index = await inv('library:get')
  expect((index.data as { items: Array<{ category: string }> }).items[0]!.category).toBe('Lluvia')
  // The library file is reachable through the restricted media protocol; traversal is not.
  const status = await page.evaluate(async () => {
    const ok = await fetch('ambience://library/sounds/rain.wav').then((r) => r.status)
    const bad = await fetch('ambience://library/..%2F..%2Fsettings.json').then((r) => r.status).catch(() => -1)
    return { ok, bad }
  })
  expect(status.ok).toBe(200)
  expect(status.bad).not.toBe(200)
  await app.close()
})
