import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { copyUnique, readJson, writeJsonAtomic } from '../../src/main/services/fsUtils'

let dir: string
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ambience-fs-'))
})
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

describe('writeJsonAtomic', () => {
  it('writes and replaces content without leaving temp files', async () => {
    const file = path.join(dir, 'nested', 'a.json')
    await writeJsonAtomic(file, { v: 1 })
    await writeJsonAtomic(file, { v: 2 })
    expect(await readJson(file)).toEqual({ v: 2 })
    expect(await fs.readdir(path.dirname(file))).toEqual(['a.json'])
  })
})

describe('copyUnique', () => {
  it('never overwrites existing files', async () => {
    const src = path.join(dir, 'src.png')
    await fs.writeFile(src, 'one')
    const dest = path.join(dir, 'out')
    const a = await copyUnique(src, dest)
    await fs.writeFile(src, 'two')
    const b = await copyUnique(src, dest)
    expect(path.basename(a)).toBe('src.png')
    expect(path.basename(b)).toBe('src-2.png')
    expect(await fs.readFile(a, 'utf8')).toBe('one')
    expect(await fs.readFile(b, 'utf8')).toBe('two')
  })
})
