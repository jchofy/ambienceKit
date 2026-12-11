import { Application, BlurFilter, Container, ImageSource, Rectangle, RenderTexture, Sprite, Texture } from 'pixi.js'
import type { Renderer } from 'pixi.js'
import { computeLoopPlan } from '@shared/engine/loopPlan'
import type { LoopPlan } from '@shared/engine/loopPlan'
import { layerSeed } from '@shared/engine/random'
import { LAYER_TYPES, numParam, strParam } from '@shared/engine/registry'
import type { Layer, Mask } from '@shared/schemas/layers'
import type { Project, VideoAsset } from '@shared/schemas/project'
import { BLEND_INDEX, createCompositePass, createMaskOverlayPass } from './compositor'
import { EFFECTS } from './effects'
import { clipLumaSignal, FIRE_LIGHT_FRAGMENT } from './effects/fireLight'
import type { EffectContext } from './effects/types'
import { MaskRenderer } from './masks'
import { QuadPass } from './quad'

export interface RenderOptions {
  /** Loop period in seconds (0 = none) used by loop-aware effects. */
  loop?: number
  /** When set, the masked-out area of this mask is tinted for editing. */
  debugMaskId?: string | null
}

export interface EngineInit {
  width: number
  height: number
  /** Existing canvas (preview); omitted = offscreen canvas for exports and tests. */
  canvas?: HTMLCanvasElement
}

type UrlResolver = (relativePath: string) => string

interface VideoEntry {
  video: HTMLVideoElement
  /** Created once dimensions are known. Uploaded via texImage2D(video), which works on a paused, seeked frame. */
  texture: Texture | null
  ready: boolean
}

/**
 * Deterministic compositor. `renderAt(t)` is a pure function of (scene, t, render size): no wall clock,
 * no Math.random. Layers are drawn bottom → top into an opaque accumulator via `composite` passes.
 */
export class SceneEngine {
  readonly app: Application
  private renderer!: Renderer
  private width = 0
  private height = 0
  private accum: [RenderTexture, RenderTexture] | null = null
  private layerRT: RenderTexture | null = null
  private overlayRT: RenderTexture | null = null
  private blurRT: RenderTexture | null = null
  private blurSprite = new Sprite()
  private blurFilter = new BlurFilter({ strength: 8, quality: 5, kernelSize: 15 })
  /** Blurred, frame-fitted copies of static images (light maps), keyed by path+size+radius. */
  private plateBlurs = new Map<string, RenderTexture>()
  private fireLightPass: QuadPass | null = null
  private levelsPass: QuadPass | null = null
  private croppedTextures = new Map<string, Texture>()
  private composite!: QuadPass
  private overlay!: QuadPass
  private masks!: MaskRenderer
  private passes = new Map<string, QuadPass>()
  private images = new Map<string, Texture | 'loading' | 'error'>()
  /** Master loop of the current scene: preview and export both wrap at `plan.seconds`. */
  private plan: LoopPlan | null = null
  /** Set by renderLayer: the layer carries its own alpha (keyed fire clip) and must composite as normal. */
  private forceNormalBlend = false
  private matteRT: RenderTexture | null = null
  private videos = new Map<string, VideoEntry>()
  private presentSprite = new Sprite()
  private scratchSprite = new Sprite()
  private emptyContainer = new Container()
  private project: Project | null = null
  private resolveUrl: UrlResolver = (p) => p
  private invalidateListeners = new Set<() => void>()

  private constructor() {
    this.app = new Application()
  }

  static async create(init: EngineInit): Promise<SceneEngine> {
    const engine = new SceneEngine()
    await engine.app.init({
      width: init.width,
      height: init.height,
      canvas: init.canvas,
      preference: 'webgl',
      antialias: false,
      autoStart: false,
      backgroundColor: 0x000000,
      resolution: 1,
      autoDensity: false,
      sharedTicker: false,
    })
    engine.renderer = engine.app.renderer
    engine.composite = createCompositePass()
    engine.overlay = createMaskOverlayPass()
    engine.masks = new MaskRenderer(engine.renderer)
    engine.app.stage.addChild(engine.presentSprite)
    engine.resize(init.width, init.height)
    return engine
  }

  get canvas(): HTMLCanvasElement {
    return this.app.canvas
  }

  get size(): { width: number; height: number } {
    return { width: this.width, height: this.height }
  }

  /** Called when something loaded asynchronously and the current frame should be re-rendered. */
  onInvalidate(listener: () => void): () => void {
    this.invalidateListeners.add(listener)
    return () => this.invalidateListeners.delete(listener)
  }

  resize(width: number, height: number): void {
    width = Math.max(16, Math.round(width))
    height = Math.max(16, Math.round(height))
    if (width === this.width && height === this.height && this.accum) return
    this.width = width
    this.height = height
    this.renderer.resize(width, height)
    this.accum?.forEach((rt) => rt.destroy(true))
    this.layerRT?.destroy(true)
    this.overlayRT?.destroy(true)
    this.matteRT?.destroy(true)
    this.matteRT = null
    this.blurRT?.destroy(true)
    this.blurRT = RenderTexture.create({ width: Math.ceil(width / 2), height: Math.ceil(height / 2) })
    this.accum = [RenderTexture.create({ width, height }), RenderTexture.create({ width, height })]
    this.layerRT = RenderTexture.create({ width, height })
    this.overlayRT = RenderTexture.create({ width, height })
  }

  setScene(project: Project, resolveUrl: UrlResolver): void {
    this.project = project
    this.resolveUrl = resolveUrl
    this.plan = computeLoopPlan(project, project.exportSettings.fps)
    // Drop shader passes and media for layers/assets that no longer exist.
    const layerIds = new Set(project.layers.map((l) => `${l.id}:${l.type}`))
    for (const [key, pass] of this.passes) {
      if (!layerIds.has(key)) {
        pass.destroy()
        this.passes.delete(key)
      }
    }
    const paths = new Set(project.assets.map((a) => a.relativePath))
    for (const m of project.masks) if (m.rasterRelativePath) paths.add(m.rasterRelativePath)
    for (const [p, tex] of this.images) {
      if (!paths.has(p)) {
        if (tex instanceof Texture) tex.destroy(true)
        this.images.delete(p)
      }
    }
    for (const [p, v] of this.videos) {
      if (!paths.has(p.replace(/#\d$/, ''))) {
        v.video.pause()
        v.video.removeAttribute('src')
        v.texture?.destroy(true)
        this.videos.delete(p)
      }
    }
    this.masks.prune(new Set(project.masks.map((m) => m.id)))
  }

  get loopPlan(): LoopPlan | null {
    return this.plan
  }

  /** Clip speed: the layer's rate times the invisible adjustment that closes it on the master loop. */
  private videoRate(layer: Layer): number {
    const adjust = this.plan?.videos.find((v) => v.layerId === layer.id)?.rateAdjust ?? 1
    return numParam(layer, 'playbackRate') * adjust
  }

  /** True while any referenced image/video is still loading. */
  get loading(): boolean {
    return [...this.images.values()].includes('loading') || [...this.videos.values()].some((v) => !v.ready)
  }

  /**
   * Seeks every video used by visible layers to its exact frame for time t and waits until decoded.
   * Required before `renderAt` in offline rendering; the live preview may skip it.
   */
  async prepareFrame(t: number, loop = 0): Promise<void> {
    const project = this.project
    if (!project) return
    // Same wrap as renderAt, so the seeked clip times are exactly the ones drawn.
    if (loop > 0) t = ((t % loop) + loop) % loop
    const waits: Promise<void>[] = []
    for (const layer of project.layers) {
      if (!layer.visible || layer.type !== 'video') continue
      const asset = this.videoAsset(layer)
      if (!asset) continue
      for (const part of this.videoPlan(layer, asset, t)) {
        const entry = this.ensureVideo(asset, part.slot)
        waits.push(
          (async () => {
            if (!entry.ready) await new Promise<void>((r) => entry.video.addEventListener('loadeddata', () => r(), { once: true }))
            entry.video.pause()
            if (Math.abs(entry.video.currentTime - part.time) > 1e-3) {
              const seeked = new Promise<void>((r) => entry.video.addEventListener('seeked', () => r(), { once: true }))
              entry.video.currentTime = part.time
              await seeked
            }
          })(),
        )
      }
    }
    await Promise.all(waits)
  }

  /** Keeps playing videos roughly in sync with the preview clock. */
  syncVideosForPreview(t: number, playing: boolean): void {
    const project = this.project
    if (!project) return
    for (const layer of project.layers) {
      if (layer.type !== 'video') continue
      const asset = this.videoAsset(layer)
      if (!asset) continue
      const plan = this.videoPlan(layer, asset, t)
      for (const slot of [0, 1] as const) {
        const part = plan.find((p) => p.slot === slot)
        const entry = part || slot === 0 ? this.ensureVideo(asset, slot) : this.videos.get(this.videoKey(asset, slot))
        if (!entry?.ready) continue
        if (!part) {
          if (!entry.video.paused) entry.video.pause()
          continue
        }
        entry.video.playbackRate = this.videoRate(layer)
        if (playing && layer.visible) {
          if (entry.video.paused) void entry.video.play().catch(() => undefined)
          if (Math.abs(entry.video.currentTime - part.time) > 0.25) entry.video.currentTime = part.time
        } else {
          if (!entry.video.paused) entry.video.pause()
          if (Math.abs(entry.video.currentTime - part.time) > 1 / 60) entry.video.currentTime = part.time
        }
      }
    }
  }

  renderAt(t: number, options: RenderOptions = {}): void {
    const project = this.project
    if (!project || !this.accum || !this.layerRT || !this.overlayRT) return
    const { width: W, height: H } = this
    const loop = options.loop ?? 0
    // Loop-aware effects repeat every `loop` seconds, so wrapping here (in double precision) is exact and
    // keeps shader time small for float32 precision on long renders.
    if (loop > 0) t = ((t % loop) + loop) % loop
    let [base, next] = this.accum
    this.renderer.render({ container: this.emptyContainer, target: base, clear: true, clearColor: [0, 0, 0, 1] })

    const background = project.assets.find((a) => a.id === project.backgroundAssetId)
    if (background?.kind === 'image') {
      const tex = this.image(background.relativePath)
      if (tex) {
        this.drawSprite(tex, { x: 0.5, y: 0.5, width: 1, height: 1, rotation: 0 }, true, base, false)
      }
    }

    const ctx: EffectContext = { time: t, loop, width: W, height: H, layers: project.layers, projectSeed: project.seed, fps: project.fps }
    for (const layer of project.layers) {
      if (!layer.visible || layer.opacity <= 0) continue
      this.forceNormalBlend = false
      if (!this.renderLayer(layer, ctx, base)) continue
      const mask = layer.maskId ? project.masks.find((m) => m.id === layer.maskId) : undefined
      const c = this.composite
      c.setFrame(W, H, t, loop, 0)
      c.setTexture('uBase', base)
      c.setTexture('uLayer', this.layerRT)
      c.set('uOpacity', layer.opacity)
      c.set('uBlend', BLEND_INDEX[this.forceNormalBlend ? 'normal' : layer.blendMode])
      if (mask) {
        c.setTexture('uMask', this.maskTexture(mask))
        c.set('uHasMask', 1)
        c.set('uMaskInvert', mask.invert !== layer.maskInvert ? 1 : 0)
      } else {
        c.setTexture('uMask', Texture.WHITE)
        c.set('uHasMask', 0)
        c.set('uMaskInvert', 0)
      }
      c.render(this.renderer, next)
      ;[base, next] = [next, base]
    }

    let finalRT = base
    const debugMask = options.debugMaskId ? project.masks.find((m) => m.id === options.debugMaskId) : undefined
    if (debugMask) {
      this.overlay.setFrame(W, H, t, loop, 0)
      this.overlay.setTexture('uBase', base)
      this.overlay.setTexture('uMask', this.maskTexture(debugMask))
      this.overlay.set('uInvert', debugMask.invert ? 1 : 0)
      this.overlay.render(this.renderer, this.overlayRT)
      finalRT = this.overlayRT
    }
    this.lastFrame = finalRT
    this.presentSprite.texture = finalRT
    this.presentSprite.width = W
    this.presentSprite.height = H
    this.renderer.render({ container: this.app.stage })
  }

  private lastFrame: RenderTexture | null = null

  /** State of the video elements (diagnostics and tests). */
  videoDiagnostics(): Array<{ path: string; currentTime: number; readyState: number; ready: boolean }> {
    return [...this.videos].map(([path, v]) => ({ path, currentTime: v.video.currentTime, readyState: v.video.readyState, ready: v.ready }))
  }

  /** RGBA pixels of the last rendered frame, row 0 = top. */
  readPixels(): Uint8ClampedArray {
    if (!this.lastFrame) throw new Error('No hay ningún fotograma renderizado')
    return this.renderer.extract.pixels(this.lastFrame).pixels as Uint8ClampedArray
  }

  destroy(): void {
    for (const p of this.passes.values()) p.destroy()
    for (const t of this.images.values()) if (t instanceof Texture) t.destroy(true)
    for (const v of this.videos.values()) {
      v.video.pause()
      v.video.removeAttribute('src')
      v.texture?.destroy(true)
    }
    this.masks.destroy()
    this.composite.destroy()
    this.overlay.destroy()
    this.accum?.forEach((rt) => rt.destroy(true))
    this.layerRT?.destroy(true)
    this.overlayRT?.destroy(true)
    this.matteRT?.destroy(true)
    this.blurRT?.destroy(true)
    for (const rt of this.plateBlurs.values()) rt.destroy(true)
    this.fireLightPass?.destroy()
    this.levelsPass?.destroy()
    this.app.destroy({ removeView: false }, { children: true })
  }

  // ---------------------------------------------------------------------------------------------

  /** Draws the layer's own content into layerRT. Returns false if there is nothing to composite. */
  private renderLayer(layer: Layer, ctx: EffectContext, base: RenderTexture): boolean {
    const target = this.layerRT!
    const def = LAYER_TYPES[layer.type]
    if (layer.type === 'image') {
      const asset = this.project!.assets.find((a) => a.id === strParam(layer, 'assetId'))
      const tex = asset?.kind === 'image' ? this.image(asset.relativePath) : null
      if (!tex) return false
      this.drawSprite(tex, layer.transform, false, target, true)
      return true
    }
    if (layer.type === 'video') {
      const asset = this.videoAsset(layer)
      if (!asset) return false
      // Loop cross-fade: the clip's tail is blended into its head so repeats have no visible cut.
      const plan = this.videoPlan(layer, asset, ctx.time).sort((a, b) => b.weight - a.weight)
      const blackPoint = numParam(layer, 'blackPoint')
      // Clips on black (fire elements) get an alpha: logs/embers opaque via the solid matte, flames
      // add their light over a backdrop they slightly cover, so they read on bright surfaces too.
      const matte = asset.background === 'black' && asset.solidMatteRelativePath ? this.image(asset.solidMatteRelativePath) : null
      this.forceNormalBlend = !!matte
      // Keyed clips are drawn to a spare target first, then keyed/levelled into layerRT.
      const keyed = blackPoint > 0.001 || !!matte
      const videoTarget = keyed ? this.overlayRT! : target
      let drawn = false
      for (const part of plan) {
        const entry = this.ensureVideo(asset, part.slot)
        if (!entry.ready || !entry.texture) continue
        entry.texture.source.update()
        this.scratchSprite.alpha = drawn ? part.weight : 1
        this.drawSprite(this.cropped(entry.texture, layer, part.slot), layer.transform, false, videoTarget, !drawn)
        drawn = true
      }
      this.scratchSprite.alpha = 1
      if (drawn && keyed) {
        if (matte) {
          this.matteRT ??= RenderTexture.create({ width: this.width, height: this.height })
          this.drawSprite(this.cropped(matte, layer, 'matte'), layer.transform, false, this.matteRT, true)
        }
        this.levelsPass ??= new QuadPass(
          'video-levels',
          /* glsl */ `
uniform float uBlack, uFire, uWood;
void main() {
  vec4 c = texture(uSrc, vUV);
  vec3 rgb = c.a > 0.0001 ? c.rgb / c.a : vec3(0.0);
  // Luminance key: mid-tones (walls, bricks) fade to black, flames keep their colour.
  float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  if (uBlack > 0.001) rgb *= smoothstep(uBlack, uBlack + 0.3, luma);
  float a = 1.0;
  if (uFire > 0.5) {
    // Coverage never exceeds the flame's own brightness: dim tips cannot darken the backdrop more
    // than they light it (no dark fringes). Emission stays premultiplied-additive on top.
    float bright = min(max(rgb.r, max(rgb.g, rgb.b)), 1.0);
    float solid = texture(uMatte, vUV).r;
    // Darken the wood only. Flames and embers are strongly saturated orange (or white-hot); wood,
    // even light bark or birch, is neutral or tan, so colour tells them apart better than brightness.
    float sat = (rgb.r - rgb.b) / max(bright, 0.001);
    float glow = max(smoothstep(0.55, 0.8, sat) * smoothstep(0.25, 0.5, bright), smoothstep(0.92, 1.0, bright));
    rgb *= 1.0 - uWood * solid * (1.0 - glow);
    float flame = min(max(rgb.r, max(rgb.g, rgb.b)), 1.0) * 0.85;
    a = max(max(solid, flame), 0.002);
  }
  finalColor = vec4(rgb * c.a, a * c.a);
}
`,
          { uBlack: { type: 'f32', value: 0 }, uFire: { type: 'f32', value: 0 }, uWood: { type: 'f32', value: 0 } },
          ['uSrc', 'uMatte'],
        )
        this.levelsPass.setFrame(ctx.width, ctx.height, ctx.time, ctx.loop, 0)
        this.levelsPass.set('uBlack', blackPoint)
        this.levelsPass.set('uFire', matte ? 1 : 0)
        this.levelsPass.set('uWood', numParam(layer, 'woodDarken'))
        this.levelsPass.setTexture('uSrc', videoTarget)
        this.levelsPass.setTexture('uMatte', matte ? this.matteRT! : Texture.WHITE)
        this.levelsPass.render(this.renderer, target)
      }
      return drawn
    }
    if (layer.type === 'fireLight') return this.renderFireLight(layer, ctx, base)
    const effect = EFFECTS[layer.type]
    if (!effect) return false
    const key = `${layer.id}:${layer.type}`
    let pass = this.passes.get(key)
    if (!pass) {
      const textures = effect.backdrop ? ['uBackdrop'] : []
      if (effect.blurRadius) textures.push('uBackdropBlur')
      pass = new QuadPass(`fx-${layer.type}`, effect.fragment, effect.uniforms, textures)
      this.passes.set(key, pass)
    }
    const override = effect.apply(pass, layer, ctx)
    const seed = override && override.seed !== undefined ? override.seed : layerSeed(ctx.projectSeed, layer.seed)
    pass.setFrame(ctx.width, ctx.height, ctx.time, ctx.loop, seed)
    if (def.positioned) {
      const tr = layer.transform
      pass.set('uBox', [tr.x, tr.y, tr.width, tr.height])
      pass.set('uBoxRot', (tr.rotation * Math.PI) / 180)
    }
    if (effect.backdrop) pass.setTexture('uBackdrop', base)
    if (effect.blurRadius) pass.setTexture('uBackdropBlur', this.blurBackdrop(base, effect.blurRadius(layer)))
    pass.render(this.renderer, target)
    return true
  }

  /** Draws a texture with a normalised transform; `cover` fits the frame like CSS object-fit: cover. */
  private drawSprite(
    texture: Texture,
    tr: { x: number; y: number; width: number; height: number; rotation: number },
    cover: boolean,
    target: RenderTexture,
    clear: boolean,
  ): void {
    const W = this.width
    const H = this.height
    const s = this.scratchSprite
    s.texture = texture
    s.anchor.set(0.5)
    if (cover) {
      const scale = Math.max(W / texture.width, H / texture.height)
      s.width = texture.width * scale
      s.height = texture.height * scale
    } else {
      s.width = tr.width * W
      s.height = tr.height * H
    }
    s.position.set(tr.x * W, tr.y * H)
    s.rotation = (tr.rotation * Math.PI) / 180
    this.renderer.render({ container: s, target, clear, clearColor: [0, 0, 0, 0] })
  }

  /** Video texture restricted to the layer's crop rectangle (normalised source coordinates). */
  private cropped(texture: Texture, layer: Layer, slot: number | string): Texture {
    const cx = numParam(layer, 'cropX')
    const cy = numParam(layer, 'cropY')
    const cw = Math.min(numParam(layer, 'cropW'), 1 - cx)
    const ch = Math.min(numParam(layer, 'cropH'), 1 - cy)
    if (cx <= 0 && cy <= 0 && cw >= 1 && ch >= 1) return texture
    const sw = texture.source.width
    const sh = texture.source.height
    const key = `${layer.id}#${slot}`
    const frame = new Rectangle(Math.round(cx * sw), Math.round(cy * sh), Math.max(1, Math.round(cw * sw)), Math.max(1, Math.round(ch * sh)))
    const existing = this.croppedTextures.get(key)
    const f = existing?.frame
    if (existing && f && existing.source === texture.source && f.x === frame.x && f.y === frame.y && f.width === frame.width && f.height === frame.height) {
      return existing
    }
    existing?.destroy(false)
    const tex = new Texture({ source: texture.source, frame })
    this.croppedTextures.set(key, tex)
    return tex
  }

  /** Light map from the background (fire off) and an AI-lit copy, modulated by the fire clip brightness. */
  private renderFireLight(layer: Layer, ctx: EffectContext, base: RenderTexture): boolean {
    const project = this.project!
    const unlit = project.assets.find((a) => a.id === project.backgroundAssetId)
    const lit = project.assets.find((a) => a.id === strParam(layer, 'litAssetId'))
    if (unlit?.kind !== 'image' || lit?.kind !== 'image') return false
    const radius = numParam(layer, 'softness')
    const litBlur = this.plateBlur(lit.relativePath, radius)
    const unlitBlur = this.plateBlur(unlit.relativePath, radius)
    if (!litBlur || !unlitBlur) return false

    let signal = 0
    const sync = project.layers.find((l) => l.id === strParam(layer, 'syncWith') && l.type === 'video')
    const clip = sync ? this.videoAsset(sync) : undefined
    if (sync && clip?.lumaCurve?.length) {
      for (const part of this.videoPlan(sync, clip, ctx.time)) {
        signal += part.weight * clipLumaSignal(clip.lumaCurve, clip.fps, part.time, numParam(layer, 'smoothing'))
      }
    }
    const k = Math.max(0, numParam(layer, 'intensity') * (1 + numParam(layer, 'flicker') * 0.35 * signal))

    this.fireLightPass ??= new QuadPass('fx-fireLight', FIRE_LIGHT_FRAGMENT, { uK: { type: 'f32', value: 1 } }, ['uBackdrop', 'uLitBlur', 'uUnlitBlur'])
    const pass = this.fireLightPass
    pass.setFrame(ctx.width, ctx.height, ctx.time, ctx.loop, 0)
    pass.set('uK', k)
    pass.setTexture('uBackdrop', base)
    pass.setTexture('uLitBlur', litBlur)
    pass.setTexture('uUnlitBlur', unlitBlur)
    pass.render(this.renderer, this.layerRT!)
    return true
  }

  /** Cover-fitted, Gaussian-blurred copy of a static image at quarter resolution (cached). */
  private plateBlur(relativePath: string, radius: number): RenderTexture | null {
    const tex = this.image(relativePath)
    if (!tex) return null
    const w = Math.max(16, Math.round(this.width / 4))
    const h = Math.max(16, Math.round(this.height / 4))
    const key = `${relativePath}|${w}x${h}|${radius.toFixed(4)}`
    const cached = this.plateBlurs.get(key)
    if (cached) return cached
    const fitted = RenderTexture.create({ width: w, height: h })
    const s = new Sprite(tex)
    s.anchor.set(0.5)
    const scale = Math.max(w / tex.width, h / tex.height)
    s.scale.set(scale)
    s.position.set(w / 2, h / 2)
    this.renderer.render({ container: s, target: fitted, clear: true })
    const out = RenderTexture.create({ width: w, height: h })
    const blurSprite = new Sprite(fitted)
    blurSprite.filters = [new BlurFilter({ strength: Math.max(0.5, radius * h), quality: 6, kernelSize: 15 })]
    this.renderer.render({ container: blurSprite, target: out, clear: true })
    s.destroy()
    blurSprite.destroy()
    fitted.destroy(true)
    // Keep the cache small: drop entries for other sizes.
    for (const [k, rt] of this.plateBlurs) {
      if (!k.includes(`|${w}x${h}|`)) {
        rt.destroy(true)
        this.plateBlurs.delete(k)
      }
    }
    this.plateBlurs.set(key, out)
    return out
  }

  /** Gaussian blur of `source` at half resolution; radius is a fraction of the frame height. */
  private blurBackdrop(source: RenderTexture, radius: number): RenderTexture {
    const rt = this.blurRT!
    const s = this.blurSprite
    s.texture = source
    s.width = rt.width
    s.height = rt.height
    this.blurFilter.strength = Math.max(0.5, (radius * this.height) / 2)
    s.filters = [this.blurFilter]
    this.renderer.render({ container: s, target: rt, clear: true })
    return rt
  }

  private maskTexture(mask: Mask): RenderTexture {
    const raster = mask.rasterRelativePath ? this.image(mask.rasterRelativePath) : null
    return this.masks.get(mask, this.width, this.height, raster)
  }

  private image(relativePath: string): Texture | null {
    const cached = this.images.get(relativePath)
    if (cached instanceof Texture) return cached
    if (cached) return null
    this.images.set(relativePath, 'loading')
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.decoding = 'async'
    img.onload = () => {
      const tex = Texture.from(img)
      tex.source.scaleMode = 'linear'
      tex.source.autoGenerateMipmaps = false
      this.images.set(relativePath, tex)
      this.invalidate()
    }
    img.onerror = () => {
      this.images.set(relativePath, 'error')
      this.invalidate()
    }
    img.src = this.resolveUrl(relativePath)
    return null
  }

  private videoAsset(layer: Layer): VideoAsset | undefined {
    const asset = this.project?.assets.find((a) => a.id === strParam(layer, 'assetId'))
    return asset?.kind === 'video' ? asset : undefined
  }

  /**
   * Which clip time(s) to show at project time t. With a loop fade F the clip repeats every P = d − F:
   * during the first F seconds of each repeat the head (x) fades in over the previous tail (x + P).
   */
  private videoPlan(layer: Layer, asset: VideoAsset, t: number): Array<{ slot: 0 | 1; time: number; weight: number }> {
    const d = asset.durationSec
    // Baked seamless loops already wrap cleanly: another dissolve would only double the flames.
    const fade = asset.seamlessLoop ? 0 : Math.min(numParam(layer, 'loopFade'), d / 3)
    const period = d - fade
    const local = (t + numParam(layer, 'offset')) * this.videoRate(layer)
    const x = ((local % period) + period) % period
    if (fade <= 0.01 || x >= fade) return [{ slot: 0, time: x, weight: 1 }]
    const w = x / fade
    const eased = w * w * (3 - 2 * w)
    return [
      { slot: 0, time: x, weight: eased },
      { slot: 1, time: Math.min(x + period, d - 0.001), weight: 1 - eased },
    ]
  }

  private videoKey(asset: VideoAsset, slot: 0 | 1): string {
    return `${asset.relativePath}#${slot}`
  }

  private ensureVideo(asset: VideoAsset, slot: 0 | 1 = 0): VideoEntry {
    const key = this.videoKey(asset, slot)
    const existing = this.videos.get(key)
    if (existing) return existing
    const video = document.createElement('video')
    video.crossOrigin = 'anonymous'
    video.muted = true
    video.loop = true
    video.playsInline = true
    video.preload = 'auto'
    // Not Pixi's VideoSource: it uploads an empty texture unless readyState >= HAVE_FUTURE_DATA, which a
    // paused video that was just seeked (offline rendering) does not reach.
    const entry: VideoEntry = { video, texture: null, ready: false }
    video.addEventListener(
      'loadeddata',
      () => {
        const source = new ImageSource({ resource: video, width: video.videoWidth, height: video.videoHeight })
        source.scaleMode = 'linear'
        entry.texture = new Texture({ source })
        entry.ready = true
        this.invalidate()
      },
      { once: true },
    )
    video.src = this.resolveUrl(asset.relativePath)
    this.videos.set(key, entry)
    return entry
  }

  private invalidate(): void {
    for (const l of this.invalidateListeners) l()
  }
}
