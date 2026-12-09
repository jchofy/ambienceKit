import { describe, expect, it } from 'vitest'
import { buildScenePrompt, SCENE_PRESETS, scenePromptParamsSchema } from '../../src/shared/prompts'

describe('buildScenePrompt', () => {
  it('includes the fields and the animation-friendly constraints', () => {
    const prompt = buildScenePrompt(scenePromptParamsSchema.parse({ theme: 'wooden cabin', weather: 'heavy rain', timeOfDay: 'night' }))
    expect(prompt).toContain('wooden cabin')
    expect(prompt).toContain('heavy rain')
    expect(prompt).toContain('16:9')
    expect(prompt).toContain('no people')
    expect(prompt).toContain('no text')
    expect(prompt).toContain('no watermark')
    expect(prompt).not.toMatch(/\.\s*\./)
  })

  it('ships the 12 requested presets with unique ids', () => {
    expect(SCENE_PRESETS).toHaveLength(12)
    expect(new Set(SCENE_PRESETS.map((p) => p.id)).size).toBe(12)
    for (const p of SCENE_PRESETS) expect(buildScenePrompt(p.params).length).toBeGreaterThan(200)
  })
})
