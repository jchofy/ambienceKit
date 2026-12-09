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
