import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildSolidMatte, solidMatteFromRange } from '../../src/main/services/media'
import { findExecutable } from '../../src/main/services/tools'

let tmp: string
let ffmpeg: string

beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ambience-matte-'))
  ffmpeg = (await findExecutable('ffmpeg', ''))!
})
afterAll(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

function grey(file: string, w: number, h: number): Uint8Array {
  return execFileSync(ffmpeg, ['-v', 'error', '-i', file, '-vf', `scale=${w}:${h},format=gray`, '-f', 'rawvideo', '-'])
}

describe('solidMatteFromRange', () => {
  it('fills holes enclosed by the pile and rejects clips that are not on black', () => {
    const w = 40
    const h = 20
    const min = new Uint8Array(w * h)
    for (let y = 8; y < 16; y++) for (let x = 10; x < 30; x++) min[y * w + x] = y > 10 && y < 13 && x > 15 && x < 25 ? 0 : 30
    const res = solidMatteFromRange(min, min, w, h)
    expect(res.blackBackground).toBe(true)
    expect(res.matte[12 * w + 20]).toBe(255) // dark hole inside the logs
    expect(res.matte[2 * w + 2]).toBe(0)
    expect(solidMatteFromRange(new Uint8Array(w * h).fill(90), new Uint8Array(w * h).fill(90), w, h).blackBackground).toBe(false)
  })
})

describe('buildSolidMatte', () => {
  it('keeps the steady logs and leaves moving flames out', async () => {
    const clip = path.join(tmp, 'fire.mp4')
    execFileSync(ffmpeg, [
      '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=24:d=3',
      '-f', 'lavfi', '-i', 'color=c=orange:s=30x30:r=24:d=3',
      '-filter_complex',
      "[0]drawbox=x=120:y=110:w=80:h=40:color=0x1a1a1a:t=fill,drawbox=x=140:y=122:w=40:h=16:color=black:t=fill[b];[b][1]overlay=x='20+t*60':y=30",
      '-pix_fmt', 'yuv420p', clip,
    ])
    const out = path.join(tmp, 'fire.matte.png')
    expect(await buildSolidMatte(ffmpeg, { width: 320, height: 180 }, clip, out)).toEqual({ blackBackground: true })
    const m = grey(out, 320, 180)
    expect(m[130 * 320 + 160]).toBeGreaterThan(240) // hole in the log block → filled
    expect(m[115 * 320 + 125]).toBeGreaterThan(240) // log
    expect(m[45 * 320 + 70]).toBeLessThan(10) // path of the moving flame
    expect(m[10 * 320 + 10]).toBeLessThan(10) // background
  })

  it('writes nothing for clips with a real background', async () => {
    const clip = path.join(tmp, 'room.mp4')
    execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24', '-t', '1', '-pix_fmt', 'yuv420p', clip])
    const out = path.join(tmp, 'room.matte.png')
    expect(await buildSolidMatte(ffmpeg, { width: 320, height: 180 }, clip, out)).toEqual({ blackBackground: false })
    await expect(fs.access(out)).rejects.toThrow()
  })
})
