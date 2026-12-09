import { describe, expect, it } from 'vitest'
import { parseCodexImageGeneration, parseEncoderList } from '../../src/main/services/dependencies'
import { redactSecrets } from '../../src/main/services/logger'

const ENCODERS = `Encoders:
 V..... = Video
 ------
 V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10 (codec h264)
 V....D libx264rgb           libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10 RGB (codec h264)
 V....D h264_videotoolbox    VideoToolbox H.264 Encoder (codec h264)
 V....D libx265              libx265 H.265 / HEVC (codec hevc)
 V....D hevc_videotoolbox    VideoToolbox H.265 Encoder (codec hevc)
 V....D hevc_nvenc           NVIDIA NVENC hevc encoder (codec hevc)
 A....D aac                  AAC (Advanced Audio Coding)
`

describe('parseEncoderList', () => {
  it('extracts supported H.264/HEVC encoders with vendor info', () => {
    const list = parseEncoderList(ENCODERS)
    expect(list.map((e) => e.name)).toEqual([
      'libx264',
      'h264_videotoolbox',
      'libx265',
      'hevc_videotoolbox',
      'hevc_nvenc',
    ])
    expect(list.find((e) => e.name === 'hevc_nvenc')).toMatchObject({ codec: 'hevc', hardware: true, vendor: 'nvidia', usable: null })
    expect(list.find((e) => e.name === 'libx264')).toMatchObject({ hardware: false, vendor: 'cpu' })
  })
})

describe('parseCodexImageGeneration', () => {
  it('reads the image_generation feature flag', () => {
    const out = `guardian_node_repl_transcript_images     under development  false
image_detail_original                    removed            false
image_generation                         stable             true
view_image                               stable             true`
    expect(parseCodexImageGeneration(out)).toBe(true)
    expect(parseCodexImageGeneration('image_generation    stable    false')).toBe(false)
    expect(parseCodexImageGeneration('other   stable  true')).toBeNull()
  })
})

describe('redactSecrets', () => {
  it('removes tokens and keys', () => {
    const text = 'key sk-abcdefghijklmnopqrstuv and Bearer abcdefghijklmnop12345 "access_token": "xyz123"'
    const out = redactSecrets(text)
    expect(out).not.toContain('sk-abcdefghijklmnopqrstuv')
    expect(out).not.toContain('abcdefghijklmnop12345')
    expect(out).not.toContain('xyz123')
    expect(out).toContain('[REDACTED]')
  })
})
