import { describe, expect, it } from 'vitest'
import { encodeArgs, pickEncoder } from '../../src/main/services/render'
import type { EncoderInfo } from '../../src/shared/schemas/settings'

const enc = (name: string, codec: 'h264' | 'hevc', hardware: boolean): EncoderInfo => ({ name, codec, hardware, vendor: hardware ? 'apple' : 'cpu', usable: true })

describe('pickEncoder', () => {
  const all = [enc('hevc_videotoolbox', 'hevc', true), enc('libx265', 'hevc', false), enc('h264_videotoolbox', 'h264', true), enc('libx264', 'h264', false)]
  it('prefers the software encoders (no keyframe pulsing) and falls back to hardware', () => {
    expect(pickEncoder('hevc', 'auto', all)).toBe('libx265')
    expect(pickEncoder('h264', 'auto', all)).toBe('libx264')
    expect(pickEncoder('hevc', 'auto', [enc('hevc_videotoolbox', 'hevc', true)])).toBe('hevc_videotoolbox')
  })
  it('honours an explicit choice only if it passed the real encode test', () => {
    expect(pickEncoder('hevc', 'hevc_videotoolbox', all)).toBe('hevc_videotoolbox')
    expect(() => pickEncoder('hevc', 'hevc_nvenc', all)).toThrow(/no está disponible/)
    expect(() => pickEncoder('hevc', 'auto', [])).toThrow(/HEVC/)
  })
})

describe('encodeArgs', () => {
  it('reads raw RGBA from stdin and writes a tagged, fixed-GOP, BT.709 MP4 without overwriting', () => {
    const a = encodeArgs({ width: 3840, height: 2160, fps: 24, frames: 1460, encoder: 'libx265', codec: 'hevc', bitrateKbps: 15000, gop: 48, output: '/x/out.mp4' })
    const line = a.join(' ')
    expect(a).toContain('-n')
    expect(line).toContain('-f rawvideo -pix_fmt rgba -s 3840x2160 -framerate 24 -i pipe:0')
    expect(line).toContain('-frames:v 1460')
    expect(line).toContain('out_color_matrix=bt709')
    expect(line).toContain('keyint=48:min-keyint=48:scenecut=0')
    expect(line).toContain('-tag:v hvc1')
    expect(a.at(-1)).toBe('/x/out.mp4')
  })
})
