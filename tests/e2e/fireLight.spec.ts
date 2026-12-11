import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'

let tmp: string
let app: ElectronApplication | undefined

async function launch(): Promise<Page> {
  app = await electron.launch({
    args: [path.resolve('out/main/index.js')],
    env: {
      ...process.env,
      AMBIENCE_USER_DATA: path.join(tmp, 'ud'),
      AMBIENCE_DATA_ROOT: path.join(tmp, 'data'),
      // Fake Codex (tests/fixtures/fake-codex.mjs): writes FAKE_IMAGE as the "edited" image.
      CODEX_HOME: path.join(tmp, 'codex-home'),
      FAKE_CODEX_MODE: 'ok',
      FAKE_IMAGE: path.join(tmp, 'lit.png'),
    },
  })
  return app.firstWindow()
}

const inv = async <T>(page: Page, channel: string, input?: unknown): Promise<T> => {
  const res = await page.evaluate(
    ([c, i]) => (window.ambience.invoke as unknown as (c: string, i?: unknown) => Promise<{ ok: boolean; data: unknown; error?: unknown }>)(c, i),
    [channel, input] as const,
  )
  if (!res.ok) throw new Error(`${channel}: ${JSON.stringify(res.error)}`)
  return res.data as T
}

test.beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ambience-firelight-'))
  await fs.mkdir(path.join(tmp, 'codex-home'))
  await fs.writeFile(path.join(tmp, 'codex-home', 'auth.json'), '{}')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x202020:s=640x360', '-frames:v', '1', path.join(tmp, 'bg.png')])
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x806040:s=640x360', '-frames:v', '1', path.join(tmp, 'lit.png')])
})

test.afterAll(async () => {
  await app?.close()
  await fs.rm(tmp, { recursive: true, force: true })
})

test('añadir «Luz de chimenea» avisa, crea la versión encendida como trabajo y la asigna sola', async () => {
  test.setTimeout(90_000)
  let page = await launch()
  await inv(page, 'settings:update', { codexPath: path.resolve('tests/fixtures/fake-codex.mjs') })
  const project = await inv<{ id: string }>(page, 'projects:create', { name: 'Navidad', durationSec: 30 })
  await inv(page, 'assets:importImages', { projectId: project.id, filePaths: [path.join(tmp, 'bg.png')] })
  await inv(page, 'projects:open', { id: project.id })
  await app!.close()
  page = await launch() // reopens the project in the editor

  await expect(page.getByTestId('editor-project-name')).toHaveText('Navidad')
  await page.getByRole('button', { name: 'Añadir capa' }).click()
  await page.getByRole('menuitem', { name: 'Luz de chimenea (IA)' }).click()
  await expect(page.getByText('necesita una versión de tu fondo con la chimenea encendida')).toBeVisible()
  await page.getByTestId('firelight-accept').click()

  // The job runs, and when it finishes the layer points at the new lit image without any click.
  await expect
    .poll(
      async () => {
        const p = await inv<{ layers: Array<{ type: string; params: Record<string, unknown> }>; assets: Array<{ id: string; litOf?: string }> }>(
          page,
          'projects:get',
          { id: project.id },
        )
        const layer = p.layers.find((l) => l.type === 'fireLight')
        const lit = p.assets.find((a) => a.litOf)
        return !!layer && !!lit && layer.params.litAssetId === lit.id
      },
      { timeout: 60_000 },
    )
    .toBe(true)

  // The «Imagen encendida» list only offers fire-lit versions, never the generated scenes.
  const options = await page.locator('[id$="-litAssetId"] option').allTextContents()
  expect(options).toHaveLength(2)
  expect(options[1]).toContain('Chimenea encendida')
})
