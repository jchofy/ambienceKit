import { projectMediaUrl } from '@shared/ipc'
import { computeLoopPlan } from '@shared/engine/loopPlan'
import { projectSchema } from '@shared/schemas/project'
import type { Project } from '@shared/schemas/project'
import { SceneEngine } from './engine/SceneEngine'
import { AudioEngine } from './audio/AudioEngine'
import type { RenderHarness } from '@shared/renderHarness'

/** Engine-only page: hosts a SceneEngine without UI (GPU tests now, offline renderer in phase 5). */
declare global {
  interface Window {
    harness: RenderHarness
  }
}

let engine: SceneEngine | null = null
let project: Project | null = null

function waitForAssets(e: SceneEngine): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      e.renderAt(0)
      if (!e.loading) resolve()
      else setTimeout(check, 30)
    }
    check()
  })
}

window.harness = {
  async init(width, height) {
    engine?.destroy()
    engine = await SceneEngine.create({ width, height })
    document.body.appendChild(engine.canvas)
  },
  async load(raw) {
    if (!engine) throw new Error('init() primero')
    project = projectSchema.parse(raw)
    const id = project.id
    engine.setScene(project, (rel) => projectMediaUrl(id, rel))
    await waitForAssets(engine)
  },
  async renderAt(t, options) {
    if (!engine) throw new Error('init() primero')
    await engine.prepareFrame(t, options?.loop)
    engine.renderAt(t, options)
  },
  loopPlan() {
    return engine?.loopPlan ?? null
  },
  async frame(index) {
    if (!engine?.loopPlan) throw new Error('load() primero')
    const { fps, seconds } = engine.loopPlan
    const t = index / fps
    await engine.prepareFrame(t, seconds)
    engine.renderAt(t, { loop: seconds })
    const px = engine.readPixels()
    return new Uint8Array(px.buffer, px.byteOffset, px.byteLength)
  },
  hash() {
    const px = engine!.readPixels()
    let h = 0x811c9dc5
    for (let i = 0; i < px.length; i++) {
      h ^= px[i]!
      h = Math.imul(h, 0x01000193)
    }
    return (h >>> 0).toString(16)
  },
  async png() {
    const px = engine!.readPixels()
    const { width, height } = engine!.size
    const c = new OffscreenCanvas(width, height)
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px), width, height), 0, 0)
    const blob = await c.convertToBlob({ type: 'image/png' })
    return await new Promise<string>((r) => {
      const fr = new FileReader()
      fr.onload = () => r(fr.result as string)
      fr.readAsDataURL(blob)
    })
  },
  async previewAudio(raw, seconds) {
    const p = projectSchema.parse(raw)
    const ctx = new OfflineAudioContext(2, Math.round(seconds * 48_000), 48_000)
    const audio = new AudioEngine(ctx)
    audio.setProject(p, computeLoopPlan(p, p.exportSettings.fps))
    await audio.play(0)
    const out = await ctx.startRendering()
    return [0, 1].map((c) => {
      const d = out.getChannelData(c)
      let sum = 0
      for (const v of d) sum += v * v
      return Math.sqrt(sum / d.length)
    })
  },
  videos() {
    return engine!.videoDiagnostics()
  },
  average(x, y, w, h) {
    const px = engine!.readPixels()
    const { width, height } = engine!.size
    const x0 = Math.floor(x * width)
    const y0 = Math.floor(y * height)
    const x1 = Math.max(x0 + 1, Math.floor((x + w) * width))
    const y1 = Math.max(y0 + 1, Math.floor((y + h) * height))
    const sum = [0, 0, 0]
    for (let j = y0; j < y1; j++)
      for (let i = x0; i < x1; i++) for (let c = 0; c < 3; c++) sum[c]! += px[(j * width + i) * 4 + c]!
    const n = (x1 - x0) * (y1 - y0)
    return sum.map((s) => s / n)
  },
}
document.title = 'ready'
