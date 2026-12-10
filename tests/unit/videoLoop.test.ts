import { describe, expect, it } from 'vitest'
import { seamlessLoopPlan } from '../../src/main/services/media'

describe('seamlessLoopPlan', () => {
  it('trims the snapped tail and dissolves 1.5 s of the head', () => {
    // Hailuo 10 s clip: 243 frames at 24 fps.
    expect(seamlessLoopPlan(243, 24)).toEqual({ fadeFrames: 36, endFrame: 237, outputFrames: 201 })
  })

  it('shortens the dissolve for short clips and refuses clips that are too short', () => {
    expect(seamlessLoopPlan(72, 24)).toEqual({ fadeFrames: 16, endFrame: 66, outputFrames: 50 })
    expect(seamlessLoopPlan(30, 30)).toBeNull()
  })
})
