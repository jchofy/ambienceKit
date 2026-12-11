import { describe, expect, it } from 'vitest'
import { computeLoopPlan, formatLoopLength } from '../../src/shared/engine/loopPlan'
import { createLayer } from '../../src/shared/engine/layers'
import type { Project, VideoAsset } from '../../src/shared/schemas/project'

function video(id: string, durationSec: number, seamlessLoop = true): VideoAsset {
  return {
    id, kind: 'video', name: id, relativePath: `videos/${id}.mp4`, width: 1920, height: 1080, durationSec, fps: 24,
    codec: 'h264', hasAlpha: false, seamlessLoop, sizeBytes: 1, importedAt: '', source: 'import',
  }
}

function scene(clips: Array<{ asset: VideoAsset; params?: Record<string, number> }>): Pick<Project, 'layers' | 'assets'> {
  const layers: Project['layers'] = []
  for (const c of clips) layers.push(createLayer('video', layers, { params: { ...createLayer('video', []).params, assetId: c.asset.id, ...c.params } }))
  return { layers, assets: clips.map((c) => c.asset) }
}

describe('computeLoopPlan', () => {
  it('loops exactly one minute when there are no clips', () => {
    expect(computeLoopPlan({ layers: [], assets: [] }, 30)).toMatchObject({ frames: 1800, seconds: 60, videos: [] })
  })

  it('adapts the length to a single fire clip without touching its speed', () => {
    // Baked Veo loop: 146 frames at 24 fps = 6.0833 s → 10 repeats = 60.833 s = 1825 frames at 30 fps.
    const plan = computeLoopPlan(scene([{ asset: video('fire', 146 / 24) }]), 30)
    expect(plan.frames).toBe(1825)
    expect(plan.videos[0]).toMatchObject({ repeats: 10, rateAdjust: 1 })
    expect(formatLoopLength(plan.seconds)).toBe('1:00,8')
  })

  it('duplicates of the same clip share the loop', () => {
    const a = video('fire', 146 / 24)
    const plan = computeLoopPlan(scene([{ asset: a }, { asset: a, params: { offset: 2.3 } }]), 30)
    expect(plan.frames).toBe(1825)
    expect(plan.videos.map((v) => v.rateAdjust)).toEqual([1, 1])
  })

  it('fits two different clips: main untouched, secondary nudged invisibly', () => {
    const plan = computeLoopPlan(scene([{ asset: video('veo', 146 / 24) }, { asset: video('hailuo', 201 / 24) }]), 30)
    const [main, second] = plan.videos
    expect(Math.abs(main!.rateAdjust - 1)).toBeLessThanOrEqual(0.0005)
    expect(Math.abs(second!.rateAdjust - 1)).toBeLessThanOrEqual(0.005)
    expect(plan.seconds).toBeGreaterThanOrEqual(60)
    // Every clip closes on the loop: whole repeats at the adjusted speed.
    for (const v of plan.videos) expect((v.repeats * v.periodSec) / plan.seconds).toBeCloseTo(1, 12)
  })

  it('accounts for playback rate and the runtime fade of unbaked clips', () => {
    // 8 s clip with a 2 s runtime fade → 6 s repeats; at 0.5× each repeat lasts 12 s → exactly 60 s.
    const plan = computeLoopPlan(scene([{ asset: video('old', 8, false), params: { loopFade: 2, playbackRate: 0.5 } }]), 30)
    expect(plan).toMatchObject({ frames: 1800 })
    expect(plan.videos[0]).toMatchObject({ repeats: 5, rateAdjust: 1 })
  })

  it('ignores hidden layers', () => {
    const s = scene([{ asset: video('fire', 146 / 24) }])
    s.layers[0]!.visible = false
    expect(computeLoopPlan(s, 30).frames).toBe(1800)
  })
})

describe('formatLoopLength', () => {
  it('formats minutes, seconds and tenths', () => {
    expect(formatLoopLength(60)).toBe('1:00')
    expect(formatLoopLength(63.04)).toBe('1:03')
    expect(formatLoopLength(72.96)).toBe('1:13')
  })
})
