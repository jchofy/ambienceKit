import { describe, expect, it } from 'vitest'
import { createLayer, createMask, DUPLICATE_VIDEO_OFFSET, duplicateLayer } from '../../src/shared/engine/layers'
import { hash01, hashU32, layerSeed, snapPeriod } from '../../src/shared/engine/random'
import { defaultParams, LAYER_TYPE_ORDER, LAYER_TYPES, numParam } from '../../src/shared/engine/registry'
import { stormBrightness, stormEvents } from '../../src/shared/engine/storm'
import { layerSchema, maskSchema } from '../../src/shared/schemas/layers'
import { migrateProject } from '../../src/main/services/projectMigrations'
import { DEFAULT_EXPORT_SETTINGS } from '../../src/shared/schemas/project'

describe('random', () => {
  it('hashU32 is the lowbias32 integer hash used in GLSL', () => {
    expect(hashU32(0)).toBe(0)
    expect(hashU32(1)).toBe(hashU32(1))
    expect(hashU32(1)).not.toBe(hashU32(2))
    expect(hash01(1, 2, 3)).toBeGreaterThanOrEqual(0)
    expect(hash01(1, 2, 3)).toBeLessThan(1)
  })
  it('layerSeed is deterministic and depends on both seeds', () => {
    expect(layerSeed(5, 9)).toBe(layerSeed(5, 9))
    expect(layerSeed(5, 9)).not.toBe(layerSeed(6, 9))
  })
  it('snapPeriod fits an integer number of periods in the loop', () => {
    expect(snapPeriod(23, 10)).toBe(10)
    expect(60 / snapPeriod(7, 60)).toBe(Math.round(60 / snapPeriod(7, 60)))
    expect(snapPeriod(7, 0)).toBe(7)
  })
})

describe('storm schedule', () => {
  const p = { interval: 6, duration: 0.35, probability: 0.9, seed: 123 }
  it('is deterministic', () => {
    expect(stormBrightness(13.37, p)).toBe(stormBrightness(13.37, p))
  })
  it('produces flashes and quiet time', () => {
    const samples = Array.from({ length: 6000 }, (_, i) => stormBrightness(i * 0.01, p))
    expect(Math.max(...samples)).toBeGreaterThan(0.5)
    expect(samples.filter((v) => v === 0).length).toBeGreaterThan(3000)
  })
  it('repeats exactly with a loop period', () => {
    for (const t of [0.2, 3.3, 7.77, 29.9]) expect(stormBrightness(t + 30, p, 30)).toBeCloseTo(stormBrightness(t, p, 30), 10)
  })
  it('lists events consistent with the brightness curve', () => {
    const events = stormEvents(0, 60, p)
    expect(events.length).toBeGreaterThan(3)
    for (const e of events) expect(stormBrightness(e.time + 0.03, p)).toBeGreaterThan(0.3)
  })
})

describe('layer registry and factory', () => {
  it('every param default is valid for its definition', () => {
    for (const type of LAYER_TYPE_ORDER) {
      for (const def of LAYER_TYPES[type].params) {
        if (def.kind === 'number') {
          expect(def.default, `${type}.${def.key}`).toBeGreaterThanOrEqual(def.min)
          expect(def.default, `${type}.${def.key}`).toBeLessThanOrEqual(def.max)
        }
      }
    }
  })
  it('creates schema-valid layers with unique names and seeds', () => {
    const a = createLayer('rain', [])
    const b = createLayer('rain', [a])
    expect(layerSchema.parse(a)).toBeTruthy()
    expect(b.name).toBe('Lluvia 2')
    expect(a.params).toEqual(defaultParams('rain'))
    const c = duplicateLayer(a, [a, b])
    expect(c.id).not.toBe(a.id)
    expect(c.seed).not.toBe(a.seed)
    expect(c.params).toEqual(a.params)
  })
  it('duplicated video layers start at a different clip time', () => {
    const v = createLayer('video', [], { params: { ...defaultParams('video'), assetId: 'x', offset: 1 } })
    const copy = duplicateLayer(v, [v])
    expect(copy.params.offset).toBeCloseTo(1 + DUPLICATE_VIDEO_OFFSET)
    expect(copy.params.assetId).toBe('x')
    expect(layerSchema.parse(copy)).toBeTruthy()
  })
  it('falls back to defaults for missing or invalid params', () => {
    const l = createLayer('fire', [])
    expect(numParam({ ...l, params: {} }, 'height')).toBe(0.75)
    expect(numParam({ ...l, params: { height: 'x' } }, 'height')).toBe(0.75)
  })
  it('creates valid masks', () => {
    expect(maskSchema.parse(createMask([]))).toBeTruthy()
  })
})

describe('project migration v1 → v2', () => {
  it('adds masks and typed layers to v1 documents', () => {
    const v1 = {
      schemaVersion: 1,
      id: 'abc',
      name: 'Old',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      durationSec: 30,
      resolution: { width: 3840, height: 2160 },
      fps: 30,
      seed: 1,
      assets: [],
      layers: [],
      audioTracks: [],
      exportSettings: DEFAULT_EXPORT_SETTINGS,
      exportStatus: 'never',
    }
    const migrated = migrateProject(v1)
    expect(migrated.schemaVersion).toBe(3)
    expect(migrated.audioMaster).toEqual({ volumeDb: 0, fadeInSec: 3, fadeOutSec: 5 })
    expect(migrated.masks).toEqual([])
    expect(migrated.layers).toEqual([])
  })
})
