import { audibleTracks, audioAsset, clipSounds, dbToGain, thunderHits, variationGain } from '@shared/engine/audioPlan'
import type { ClipSound } from '@shared/engine/audioPlan'
import type { LoopPlan } from '@shared/engine/loopPlan'
import { projectMediaUrl } from '@shared/ipc'
import type { AudioTrack, Project } from '@shared/schemas/project'

/**
 * Preview mix with Web Audio, driven by the editor's transport and by the same decisions as the render
 * (`shared/engine/audioPlan`): per track input (mono up-mixed to stereo, like the render) → high-pass →
 * low-pass → level × variation → pan → meter → master → meter → speakers.
 */

/** Web Audio's lowpass/highpass Q is in dB: −3.01 dB = Q 1/√2, FFmpeg's default and the thunder filter's. */
const BUTTERWORTH_Q_DB = 20 * Math.log10(Math.SQRT1_2)
const LOOKAHEAD = 0.5
const SEEK_TOLERANCE = 0.3

interface Chain {
  input: GainNode
  highpass: BiquadFilterNode
  lowpass: BiquadFilterNode
  level: GainNode
  panner: StereoPannerNode
  meter: AnalyserNode
  source: AudioBufferSourceNode | null
  /** What the running source plays (asset + loop file), to restart it when that changes. */
  sourceKey: string
}

export interface Levels {
  master: number
  tracks: Record<string, number>
}

export class AudioEngine {
  readonly ctx: BaseAudioContext
  private master: GainNode
  private masterMeter: AnalyserNode
  private chains = new Map<string, Chain>()
  private buffers = new Map<string, Promise<AudioBuffer | null>>()
  private project: Project | null = null
  private loop = 0
  private clips: ClipSound[] = []
  private playing = false
  /** Transport time ↔ context time while playing. */
  private anchor = { t: 0, ctx: 0 }
  private lastT = 0
  private scheduled = new Set<string>()
  private oneShots = new Set<AudioBufferSourceNode>()

  constructor(ctx: BaseAudioContext = new AudioContext({ latencyHint: 'playback' })) {
    this.ctx = ctx
    this.master = ctx.createGain()
    this.masterMeter = ctx.createAnalyser()
    this.masterMeter.fftSize = 2048
    this.master.connect(this.masterMeter).connect(ctx.destination)
  }

  /** Applies the project's tracks and clip sounds (new, removed, changed). Call on every project change. */
  setProject(project: Project, plan: Pick<LoopPlan, 'seconds' | 'videos'>): void {
    this.project = project
    this.loop = plan.seconds
    this.clips = clipSounds(project, plan, true)
    this.master.gain.value = dbToGain(project.audioMaster.volumeDb)
    for (const [id, chain] of this.chains) {
      if (!project.audioTracks.some((t) => t.id === id) && !this.clips.some((c) => clipKey(c) === id)) {
        this.stopSource(chain)
        chain.meter.disconnect()
        this.chains.delete(id)
      }
    }
    const audible = new Set(audibleTracks(project).map((t) => t.id))
    for (const track of project.audioTracks) {
      const chain = this.chains.get(track.id) ?? this.createChain(track.id)
      chain.highpass.frequency.value = track.highpassHz > 0 ? track.highpassHz : 1
      chain.lowpass.frequency.value = track.lowpassHz > 0 ? track.lowpassHz : Math.min(20_000, this.ctx.sampleRate / 2)
      chain.panner.pan.value = track.pan
      chain.input.gain.value = audible.has(track.id) ? 1 : 0
      this.setLevel(track, this.currentTime())
      if (track.type === 'ambient') {
        const key = this.ambientKey(track)
        if (key !== chain.sourceKey) {
          this.stopSource(chain)
          chain.sourceKey = key
          if (this.playing && key) void this.startAmbient(track, chain)
        }
      }
    }
    for (const clip of this.clips) {
      const chain = this.chains.get(clipKey(clip)) ?? this.createChain(clipKey(clip))
      chain.input.gain.value = clip.muted ? 0 : 1
      chain.level.gain.setTargetAtTime(dbToGain(clip.volumeDb), this.ctx.currentTime, 0.05)
      // Speed or start changed (loop plan, layer speed/offset): restart in step with the picture.
      const key = `${clip.asset.audioRelativePath}@${clip.rate}@${clip.startClip}`
      if (key !== chain.sourceKey) {
        this.stopSource(chain)
        chain.sourceKey = key
        if (this.playing) void this.startClip(clip, chain)
      }
    }
  }

  async play(t: number): Promise<void> {
    if (this.ctx instanceof AudioContext && this.ctx.state !== 'running') await this.ctx.resume()
    this.stopAll()
    this.playing = true
    this.anchor = { t, ctx: this.ctx.currentTime }
    this.lastT = t
    this.scheduled.clear()
    const starts: Array<Promise<void>> = []
    for (const track of this.project?.audioTracks ?? []) {
      const chain = this.chains.get(track.id)
      if (chain && track.type === 'ambient') starts.push(this.startAmbient(track, chain))
    }
    for (const clip of this.clips) {
      const chain = this.chains.get(clipKey(clip))
      if (chain) starts.push(this.startClip(clip, chain))
    }
    this.tick(t)
    await Promise.all(starts)
  }

  pause(): void {
    this.playing = false
    this.stopAll()
  }

  /** Called with the transport time on every animation frame while playing. */
  tick(t: number): void {
    if (!this.playing || !this.project) return
    const expected = this.currentTime()
    const wrapped = t + this.loop * 0.5 < this.lastT // the preview restarted the master loop
    if (!wrapped && Math.abs(t - expected) > SEEK_TOLERANCE) {
      void this.play(t) // the user moved the playhead
      return
    }
    if (wrapped) {
      // Ambient beds keep flowing (they run on in the real video); only the thunder schedule restarts.
      this.anchor = { t, ctx: this.ctx.currentTime }
      this.scheduled.clear()
    }
    this.lastT = t
    for (const track of this.project.audioTracks) this.setLevel(track, t)
    this.scheduleThunder(t)
  }

  /** RMS level in dBFS of the master and of each track (−Infinity when silent). */
  levels(): Levels {
    const tracks: Record<string, number> = {}
    for (const [id, chain] of this.chains) tracks[id] = rmsDb(chain.meter)
    return { master: rmsDb(this.masterMeter), tracks }
  }

  dispose(): void {
    this.pause()
    if (this.ctx instanceof AudioContext) void this.ctx.close()
  }

  // ── internals ────────────────────────────────────────────────────────────────────────────────

  private currentTime(): number {
    return this.playing ? this.anchor.t + (this.ctx.currentTime - this.anchor.ctx) : this.lastT
  }

  private createChain(id: string): Chain {
    const c = this.ctx
    const input = c.createGain()
    // Up-mix mono to stereo before the panner, as the render does (aformat=stereo), so pan sounds the same.
    input.channelCount = 2
    input.channelCountMode = 'explicit'
    const highpass = new BiquadFilterNode(c, { type: 'highpass', Q: BUTTERWORTH_Q_DB, frequency: 1 })
    const lowpass = new BiquadFilterNode(c, { type: 'lowpass', Q: BUTTERWORTH_Q_DB, frequency: 20_000 })
    const level = c.createGain()
    const panner = c.createStereoPanner()
    const meter = c.createAnalyser()
    meter.fftSize = 2048
    input.connect(highpass).connect(lowpass).connect(level).connect(panner).connect(meter).connect(this.master)
    const chain: Chain = { input, highpass, lowpass, level, panner, meter, source: null, sourceKey: '' }
    this.chains.set(id, chain)
    return chain
  }

  private setLevel(track: AudioTrack, t: number): void {
    const chain = this.chains.get(track.id)
    if (!chain) return
    const v = dbToGain(track.volumeDb) * (track.type === 'ambient' ? variationGain(track, t) : 1)
    chain.level.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05)
  }

  private ambientKey(track: AudioTrack): string {
    const asset = this.project && audioAsset(this.project, track.assetId)
    return asset ? `${asset.id}:${asset.loopRelativePath ?? asset.relativePath}` : ''
  }

  private buffer(relativePath: string): Promise<AudioBuffer | null> {
    if (!this.project) return Promise.resolve(null)
    const url = projectMediaUrl(this.project.id, relativePath)
    let p = this.buffers.get(url)
    if (!p) {
      p = fetch(url)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((data) => this.ctx.decodeAudioData(data))
        .catch((e: unknown) => {
          console.warn('No se pudo cargar el sonido', relativePath, e)
          this.buffers.delete(url)
          return null
        })
      this.buffers.set(url, p)
    }
    return p
  }

  private async startAmbient(track: AudioTrack, chain: Chain): Promise<void> {
    const asset = this.project && audioAsset(this.project, track.assetId)
    if (!asset) return
    const key = chain.sourceKey
    const buf = await this.buffer(asset.loopRelativePath ?? asset.relativePath)
    // Bail out if playback stopped or the track changed while the file was loading.
    if (!buf || !this.playing || chain.sourceKey !== key || chain.source) return
    const src = new AudioBufferSourceNode(this.ctx, { buffer: buf, loop: true })
    src.connect(chain.input)
    const now = this.currentTime()
    const pos = (((track.offset + now) % buf.duration) + buf.duration) % buf.duration
    src.start(this.ctx.currentTime, pos)
    chain.source = src
  }

  /** Clip sound at the picture's clip time and speed (it wraps exactly with the picture). */
  private async startClip(clip: ClipSound, chain: Chain): Promise<void> {
    const key = chain.sourceKey
    const buf = await this.buffer(clip.asset.audioRelativePath)
    if (!buf || !this.playing || chain.sourceKey !== key || chain.source) return
    const src = new AudioBufferSourceNode(this.ctx, { buffer: buf, loop: true, playbackRate: clip.rate })
    src.connect(chain.input)
    const d = buf.duration
    const pos = (((clip.startClip + this.currentTime() * clip.rate) % d) + d) % d
    src.start(this.ctx.currentTime, pos)
    chain.source = src
  }

  private scheduleThunder(t: number): void {
    const project = this.project!
    for (const track of audibleTracks(project).filter((x) => x.type === 'thunder')) {
      const chain = this.chains.get(track.id)
      if (!chain) continue
      for (const hit of thunderHits(project, track, t, t + LOOKAHEAD, this.loop)) {
        const key = `${track.id}:${hit.time.toFixed(4)}`
        if (this.scheduled.has(key)) continue
        this.scheduled.add(key)
        const asset = audioAsset(project, hit.assetId)
        if (!asset) continue
        const when = this.ctx.currentTime + Math.max(0, hit.time - t)
        void this.buffer(asset.relativePath).then((buf) => {
          if (!buf || !this.playing) return
          const src = new AudioBufferSourceNode(this.ctx, { buffer: buf })
          const gain = new GainNode(this.ctx, { gain: hit.gain })
          let tail: AudioNode = gain
          if (hit.lowpassHz > 0) tail = gain.connect(new BiquadFilterNode(this.ctx, { type: 'lowpass', Q: BUTTERWORTH_Q_DB, frequency: hit.lowpassHz }))
          src.connect(gain)
          tail.connect(chain.input)
          src.onended = () => this.oneShots.delete(src)
          this.oneShots.add(src)
          src.start(Math.max(when, this.ctx.currentTime))
        })
      }
    }
  }

  private stopSource(chain: Chain): void {
    try {
      chain.source?.stop()
    } catch {
      // never started
    }
    chain.source?.disconnect()
    chain.source = null
  }

  private stopAll(): void {
    for (const chain of this.chains.values()) this.stopSource(chain)
    for (const s of this.oneShots) {
      try {
        s.stop()
      } catch {
        // already ended
      }
    }
    this.oneShots.clear()
  }
}

function rmsDb(meter: AnalyserNode): number {
  const data = new Float32Array(meter.fftSize)
  meter.getFloatTimeDomainData(data)
  let sum = 0
  for (const v of data) sum += v * v
  const rms = Math.sqrt(sum / data.length)
  return rms > 0 ? 20 * Math.log10(rms) : -Infinity
}

/** Mixer/meter id of a clip sound. */
export function clipKey(clip: Pick<ClipSound, 'layerId'>): string {
  return `clip:${clip.layerId}`
}
