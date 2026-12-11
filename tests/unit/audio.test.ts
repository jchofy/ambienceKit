import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { audibleTracks, clipSounds, thunderHits, variationExpr, variationGain } from '../../src/shared/engine/audioPlan'
import { stormEvents } from '../../src/shared/engine/storm'
import { audioPeaks, storeAudio } from '../../src/main/services/audio'
import { mixArgs, panFilter, renderThunderLoop } from '../../src/main/services/audioMix'
import { probeMedia } from '../../src/main/services/media'
import { findExecutable } from '../../src/main/services/tools'
import { audioTrackSchema, projectSchema } from '../../src/shared/schemas/project'
import type { AudioAsset, AudioTrack, Project } from '../../src/shared/schemas/project'
import { DEFAULT_EXPORT_SETTINGS } from '../../src/shared/schemas/project'

let tmp: string
let ffmpeg: string
let ffprobe: string

beforeAll(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ambience-audio-'))
  ffmpeg = (await findExecutable('ffmpeg', ''))!
  ffprobe = (await findExecutable('ffprobe', ''))!
})

afterAll(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

/** Decodes the first channel to float samples at 48 kHz. */
function samples(file: string): Float32Array {
  const buf = execFileSync(ffmpeg, ['-v', 'error', '-i', file, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { maxBuffer: 1 << 28 })
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4)
}

/** |last → first| jump when the file loops, against the largest step between neighbouring samples inside it. */
function seam(s: Float32Array): { seam: number; maxStep: number } {
  let maxStep = 0
  for (let i = 1; i < s.length; i++) maxStep = Math.max(maxStep, Math.abs(s[i]! - s[i - 1]!))
  return { seam: Math.abs(s[0]! - s[s.length - 1]!), maxStep }
}

function sine(file: string, sec: number, freq = 441, extra: string[] = []) {
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=${freq}:sample_rate=48000:duration=${sec}`, ...extra, '-ac', '2', file])
}

function project(tracks: Array<Partial<AudioTrack>>, assets: AudioAsset[], layers: Project['layers'] = []): Project {
  return projectSchema.parse({
    schemaVersion: 3,
    id: 'p1',
    name: 'Audio',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    durationSec: 30,
    resolution: { width: 1920, height: 1080 },
    fps: 30,
    seed: 5,
    assets,
    layers,
    masks: [],
    audioTracks: tracks.map((t, i) => audioTrackSchema.parse({ id: `t${i}`, name: `Pista ${i}`, type: 'ambient', ...t })),
    exportSettings: DEFAULT_EXPORT_SETTINGS,
    exportStatus: 'never',
  })
}

function asset(id: string, rel: string, extra: Partial<AudioAsset> = {}): AudioAsset {
  return { id, kind: 'audio', name: id, relativePath: rel, durationSec: 10, sampleRate: 48000, channels: 2, codec: 'pcm', peaks: [], sizeBytes: 1, importedAt: '', source: 'import', ...extra }
}

describe('importar sonido', () => {
  it('guarda el original intacto y una copia en bucle sin corte (D − F)', async () => {
    const src = path.join(tmp, 'rain.wav')
    sine(src, 10)
    const stored = await storeAudio(ffmpeg, src, path.join(tmp, 'store'), 10)
    expect(stored.loopFile).toMatch(/-bucle\.flac$/)
    expect(await fs.readFile(stored.file)).toEqual(await fs.readFile(src))
    const info = await probeMedia(ffprobe, stored.loopFile!)
    expect(info.durationSec).toBeCloseTo(8, 1) // 10 s − 2 s cross-fade
    const s = seam(samples(stored.loopFile!))
    expect(s.seam).toBeLessThan(s.maxStep * 1.5)
  })

  it('los sonidos cortos (truenos) se quedan sin bucle', async () => {
    const src = path.join(tmp, 'thunder.wav')
    sine(src, 3)
    expect((await storeAudio(ffmpeg, src, path.join(tmp, 'store2'), 3)).loopFile).toBeUndefined()
  })

  it('mide la forma de onda: silencio y luego tono', async () => {
    const src = path.join(tmp, 'half.wav')
    execFileSync(ffmpeg, [
      '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono:d=2', '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000:duration=2',
      '-filter_complex', '[0][1]concat=n=2:v=0:a=1', src,
    ])
    const peaks = await audioPeaks(ffmpeg, src, 4, 100)
    expect(peaks).toHaveLength(100)
    expect(Math.max(...peaks.slice(0, 45))).toBe(0)
    expect(Math.min(...peaks.slice(55))).toBeGreaterThan(0.1)
  })
})

describe('plan de audio compartido', () => {
  it('mute y solo deciden qué pistas suenan', () => {
    const a = asset('a1', 'audio/a.wav')
    expect(audibleTracks(project([{ assetId: 'a1' }, { assetId: 'a1', muted: true }], [a]))).toHaveLength(1)
    expect(audibleTracks(project([{ assetId: 'a1' }, { assetId: 'a1', solo: true }], [a])).map((t) => t.id)).toEqual(['t1'])
    expect(audibleTracks(project([{ assetId: 'missing' }], [a]))).toHaveLength(0)
  })

  it('la variación de FFmpeg es la misma curva que la de la vista previa', () => {
    const track = { seed: 1234, variation: 0.7 }
    const expr = variationExpr(track)
    const evalAt = (t: number) => new Function('t', 'PI', 'sin', `return ${expr}`)(t, Math.PI, Math.sin) as number
    for (const t of [0, 3.3, 17, 99.5, 1800]) expect(evalAt(t)).toBeCloseTo(variationGain(track, t), 9)
    for (let t = 0; t < 300; t += 1.7) {
      expect(variationGain(track, t)).toBeLessThanOrEqual(1)
      expect(variationGain(track, t)).toBeGreaterThanOrEqual(1 - 0.6 * 0.7 - 1e-9)
    }
  })

  it('cada trueno llega tras un destello real de la capa de relámpagos y se repite con el bucle', () => {
    const lightning = {
      id: 'l1', name: 'Relámpagos', type: 'lightning' as const, visible: true, locked: false, opacity: 1, blendMode: 'screen' as const,
      transform: { x: 0.5, y: 0.5, width: 1, height: 1, rotation: 0 }, maskInvert: false, seed: 77, params: { interval: 6, probability: 1 },
    }
    const p = project([{ type: 'thunder', assetIds: ['th1', 'th2'], syncWith: 'l1', distance: 0.5 }], [asset('th1', 'a/1.wav'), asset('th2', 'a/2.wav')], [lightning])
    const track = p.audioTracks[0]!
    const loop = 60
    const hits = thunderHits(p, track, 0, 2 * loop, loop)
    expect(hits.length).toBeGreaterThan(10)
    const flashes = stormEvents(-10, 2 * loop, { interval: 6, duration: 0.35, probability: 1, seed: 0 }, loop) // shape only
    expect(flashes.length).toBeGreaterThan(0)
    for (const h of hits) {
      expect(h.time - h.flashTime).toBeGreaterThan(0.1)
      expect(h.time - h.flashTime).toBeLessThan(5)
      expect(['th1', 'th2']).toContain(h.assetId)
    }
    const first = hits.filter((h) => h.time < loop)
    const second = hits.filter((h) => h.time >= loop && h.time < 2 * loop)
    // Same thunder (time, sound, level) in every repetition of the loop, give or take the boundary.
    for (const h of first.filter((x) => x.time > 5 && x.time < loop - 5)) {
      const twin = second.find((x) => Math.abs(x.time - (h.time + loop)) < 1e-6)
      expect(twin, `trueno en ${h.time}`).toBeDefined()
      expect(twin!.assetId).toBe(h.assetId)
      expect(twin!.gain).toBeCloseTo(h.gain, 9)
    }
  })

  it('el pan imita a StereoPannerNode', () => {
    expect(panFilter(0)).toBeNull()
    expect(panFilter(-1)).toBe('pan=stereo|c0=c0+1.000000*c1|c1=0.000000*c1')
    expect(panFilter(1)).toBe('pan=stereo|c0=0.000000*c0|c1=c1+1.000000*c0')
  })
})

describe('mezcla del render', () => {
  it('bucle: dura exactamente lo pedido y empalma sin corte; final: fundido de entrada', async () => {
    const dir = path.join(tmp, 'mix')
    await fs.mkdir(dir)
    sine(path.join(dir, 'bed.wav'), 10, 300)
    const stored = await storeAudio(ffmpeg, path.join(dir, 'bed.wav'), path.join(dir, 'audio'), 10)
    const bed = asset('b1', path.relative(dir, stored.file), { loopRelativePath: path.relative(dir, stored.loopFile!), loopDurationSec: 8 })
    const p = project([{ assetId: 'b1', volumeDb: -3, variation: 0.3, lowpassHz: 4000, pan: 0.3, offset: 3 }], [bed])
    const fileOf = (id: string, loop: boolean) => path.join(dir, loop ? bed.loopRelativePath! : bed.relativePath)

    // AAC adds priming; the seam is measured on a lossless mix of the same graph.
    const loopWav = path.join(dir, 'loop.wav')
    const args = mixArgs(p, { lengthSec: 13, mode: 'loop', bitrateKbps: 192, output: loopWav }, fileOf, new Map())
    execFileSync(ffmpeg, args.map((a) => (a === 'aac' ? 'pcm_f32le' : a)).filter((a, i, all) => !(a === '-b:a' || all[i - 1] === '-b:a')))
    const s = samples(loopWav)
    expect(s.length).toBe(13 * 48000)
    const sm = seam(s)
    expect(sm.seam).toBeLessThan(sm.maxStep * 1.5)

    const finalM4a = path.join(dir, 'final.m4a')
    execFileSync(ffmpeg, mixArgs(p, { lengthSec: 20, mode: 'final', bitrateKbps: 192, output: finalM4a }, fileOf, new Map()))
    const info = await probeMedia(ffprobe, finalM4a)
    expect(info).toMatchObject({ kind: 'audio', channels: 2, sampleRate: 48000, codec: 'aac' })
    expect(info.durationSec).toBeCloseTo(20, 1)
    const f = samples(finalM4a)
    const rms = (a: Float32Array) => Math.sqrt(a.reduce((acc, v) => acc + v * v, 0) / a.length)
    expect(rms(f.subarray(2400, 4800))).toBeLessThan(rms(f.subarray(48000 * 8, 48000 * 9)) * 0.3) // fading in
  })

  it('truenos: un periodo del bucle con sonido justo después de cada destello', async () => {
    const dir = path.join(tmp, 'thunder')
    await fs.mkdir(dir)
    execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'anoisesrc=d=1.5:c=brown:a=0.5:r=48000', '-af', 'afade=t=out:st=0.2:d=1.3', '-ac', '2', path.join(dir, 'th.wav')])
    const lightning = {
      id: 'l1', name: 'R', type: 'lightning' as const, visible: true, locked: false, opacity: 1, blendMode: 'screen' as const,
      transform: { x: 0.5, y: 0.5, width: 1, height: 1, rotation: 0 }, maskInvert: false, seed: 3, params: { interval: 5, probability: 1 },
    }
    const p = project([{ type: 'thunder', assetIds: ['th'], syncWith: 'l1', distance: 0 }], [asset('th', 'th.wav', { durationSec: 1.5 })], [lightning])
    const out = path.join(dir, 'loop.wav')
    const count = await renderThunderLoop(ffmpeg, p, p.audioTracks[0]!, 20, () => path.join(dir, 'th.wav'), out)
    const s = samples(out)
    expect(s.length).toBe(20 * 48000)
    const hits = thunderHits(p, p.audioTracks[0]!, 0, 20, 20).map((h) => h.time)
    expect(count).toBe(hits.length)
    expect(hits.length).toBeGreaterThan(2)
    const level = (t: number) => {
      const i = Math.round(t * 48000)
      let m = 0
      for (let k = i; k < i + 4800 && k < s.length; k++) m = Math.max(m, Math.abs(s[k]!))
      return m
    }
    for (const t of hits) expect(level(t)).toBeGreaterThan(0.05)
    // Silence before the first strike (nothing wraps from the end: the last strike ends before it).
    expect(level(Math.max(0, hits[0]! - 0.3))).toBeLessThan(0.05)
  })
})

describe('sonido de los clips de vídeo', () => {
  it('se hornea con el mismo bucle que la imagen: misma duración y sin corte', async () => {
    const { bakeLoopAudio, bakeSeamlessLoop, seamlessLoopPlan, countVideoFrames } = await import('../../src/main/services/media')
    const dir = path.join(tmp, 'clip')
    await fs.mkdir(dir)
    const src = path.join(dir, 'fire.mp4')
    execFileSync(ffmpeg, [
      '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=24:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=6',
      '-af', 'volume=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src,
    ])
    const plan = seamlessLoopPlan(await countVideoFrames(ffprobe, src), 24)!
    await bakeSeamlessLoop(ffmpeg, src, path.join(dir, 'loop.mp4'), plan, 24)
    await bakeLoopAudio(ffmpeg, src, path.join(dir, 'loop.flac'), plan, 24)
    const s = samples(path.join(dir, 'loop.flac'))
    expect(s.length).toBe((plan.outputFrames / 24) * 48000) // exactly as long as the baked picture
    const sm = seam(s)
    expect(sm.seam).toBeLessThan(sm.maxStep * 1.5)
  })

  it('suena por defecto, se quita con «Silenciar sonido» y sigue la velocidad del plan del bucle', () => {
    const video = {
      id: 'v1', kind: 'video' as const, name: 'fuego', relativePath: 'videos/f.mp4', audioRelativePath: 'videos/f-sonido.flac', width: 320, height: 180,
      durationSec: 6, fps: 24, codec: 'h264', hasAlpha: false, seamlessLoop: true, sizeBytes: 1, importedAt: '', source: 'import' as const,
    }
    const layer = (params: Record<string, unknown>) => ({
      id: 'L', name: 'Fuego', type: 'video' as const, visible: true, locked: false, opacity: 1, blendMode: 'normal' as const,
      transform: { x: 0.5, y: 0.5, width: 1, height: 1, rotation: 0 }, maskInvert: false, seed: 1, params: { assetId: 'v1', ...params },
    })
    const p = (params: Record<string, unknown>) => ({ ...project([], []), assets: [video], layers: [layer(params)] })
    const plan = { videos: [{ layerId: 'L', rateAdjust: 1.0004 }] } as never
    const [c] = clipSounds(p({ offset: 7, playbackRate: 1 }), plan)
    expect(c!.rate).toBeCloseTo(1.0004, 9)
    expect(c!.startClip).toBeCloseTo((7 * 1.0004) % 6, 9)
    expect(clipSounds(p({ soundMuted: true }), plan)).toEqual([])
    expect(clipSounds(p({ soundMuted: true }), plan, true)[0]!.muted).toBe(true)
  })

  it('en la mezcla del render el sonido cae en el instante del clip que muestra la imagen', async () => {
    const dir = path.join(tmp, 'clipsync')
    await fs.mkdir(dir)
    // 6 s clip sound: tone with a 0.5 s silent gap at clip time 4.0 s.
    execFileSync(ffmpeg, [
      '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=6', '-af', "volume=4,volume=enable='between(t,4,4.5)':volume=0", '-ac', '2', path.join(dir, 's.flac'),
    ])
    const video = {
      id: 'v1', kind: 'video' as const, name: 'fuego', relativePath: 'f.mp4', audioRelativePath: 's.flac', width: 320, height: 180,
      durationSec: 6, fps: 24, codec: 'h264', hasAlpha: false, seamlessLoop: true, sizeBytes: 1, importedAt: '', source: 'import' as const,
    }
    const p = {
      ...project([], []),
      audioMaster: { volumeDb: 0, fadeInSec: 0, fadeOutSec: 0 },
      assets: [video],
      layers: [{
        id: 'L', name: 'Fuego', type: 'video' as const, visible: true, locked: false, opacity: 1, blendMode: 'normal' as const,
        transform: { x: 0.5, y: 0.5, width: 1, height: 1, rotation: 0 }, maskInvert: false, seed: 1, params: { assetId: 'v1', offset: 1.5 },
      }],
    }
    const out = path.join(dir, 'mix.wav')
    const args = mixArgs(p, { lengthSec: 14, mode: 'final', bitrateKbps: 192, output: out }, () => '', new Map(), clipSounds(p, null), (rel) => path.join(dir, rel))
    execFileSync(ffmpeg, args.map((a) => (a === 'aac' ? 'pcm_f32le' : a)).filter((a, i, all) => !(a === '-b:a' || all[i - 1] === '-b:a')))
    const s = samples(out)
    const rmsAt = (t: number) => {
      const i = Math.round(t * 48000)
      let acc = 0
      for (let k = i; k < i + 4800; k++) acc += s[k]! ** 2
      return Math.sqrt(acc / 4800)
    }
    // Picture: clip time = t + 1.5 → the gap (clip 4.0–4.5 s) is on screen at t = 2.5 s and again at 8.5 s.
    for (const t of [2.55, 8.55]) expect(rmsAt(t)).toBeLessThan(0.01)
    for (const t of [1.5, 3.5, 7.0, 10.0]) expect(rmsAt(t)).toBeGreaterThan(0.2)
  })
})
