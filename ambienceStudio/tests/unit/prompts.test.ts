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

describe('effect-ready prompts', () => {
  it('asks for an unlit, empty firebox and no painted steam', () => {
    const prompt = buildScenePrompt(scenePromptParamsSchema.parse({ theme: 'cabin', fireplace: 'empty' }))
    expect(prompt).toContain('unlit')
    expect(prompt).toContain('no flames')
    expect(prompt).toContain('no logs')
    expect(prompt).not.toContain('unlit logs')
    expect(prompt).toContain('No visible steam')
  })
  it('presets with a fireplace default to an empty one and never ask for painted fire or steam', () => {
    for (const p of SCENE_PRESETS) {
      const text = buildScenePrompt(p.params).toLowerCase()
      expect(text).not.toMatch(/burning logs|crackling|steaming/)
      if (/fireplace|hearth/.test(p.params.objects)) expect(p.params.fireplace).toBe('empty')
    }
  })
  it('prepares candles for animated flames by default (glow kept, no flame, no wick)', () => {
    const on = buildScenePrompt(scenePromptParamsSchema.parse({ theme: 'cabin', objects: 'candles' }))
    expect(on).toMatch(/NO flame and NO visible wick/)
    expect(on).toMatch(/candlelight they cast on nearby surfaces/)
    const off = buildScenePrompt(scenePromptParamsSchema.parse({ theme: 'cabin', candlesReadyForFlames: false }))
    expect(off).not.toMatch(/NO visible wick/)
  })
})
