import { BlurFilter, Container, Graphics, RenderTexture, Sprite } from 'pixi.js'
import type { Renderer, Texture } from 'pixi.js'
import type { Mask } from '@shared/schemas/layers'

/**
 * Rasterises a mask at the current render size: optional PNG base, then vector shapes in order
 * (add = white, subtract = black), then feathering with a Gaussian blur proportional to frame height.
 */
export class MaskRenderer {
  private cache = new Map<string, { key: string; rt: RenderTexture }>()
  private scratch: RenderTexture | null = null

  constructor(private readonly renderer: Renderer) {}

  get(mask: Mask, width: number, height: number, raster: Texture | null): RenderTexture {
    const key = `${width}x${height}|${raster ? raster.uid : 'none'}|${JSON.stringify(mask)}`
    const hit = this.cache.get(mask.id)
    if (hit && hit.key === key) return hit.rt
    const rt = hit && hit.rt.width === width && hit.rt.height === height ? hit.rt : RenderTexture.create({ width, height })
    if (hit && hit.rt !== rt) hit.rt.destroy(true)
    this.draw(mask, width, height, raster, rt)
    this.cache.set(mask.id, { key, rt })
    return rt
  }

  prune(activeIds: Set<string>): void {
    for (const [id, entry] of this.cache) {
      if (!activeIds.has(id)) {
        entry.rt.destroy(true)
        this.cache.delete(id)
      }
    }
  }

  destroy(): void {
    for (const e of this.cache.values()) e.rt.destroy(true)
    this.cache.clear()
    this.scratch?.destroy(true)
  }

  private draw(mask: Mask, W: number, H: number, raster: Texture | null, target: RenderTexture): void {
    const root = new Container()
    const bg = new Graphics().rect(0, 0, W, H).fill(0x000000)
    root.addChild(bg)
    if (raster) {
      const s = new Sprite(raster)
      s.width = W
      s.height = H
      root.addChild(s)
    }
    const g = new Graphics()
    for (const shape of mask.shapes) {
      const color = shape.op === 'add' ? 0xffffff : 0x000000
      switch (shape.type) {
        case 'rect':
          g.rect(shape.x * W, shape.y * H, shape.w * W, shape.h * H).fill(color)
          break
        case 'ellipse':
          g.ellipse(shape.cx * W, shape.cy * H, Math.abs(shape.rx * W), Math.abs(shape.ry * H)).fill(color)
          break
        case 'polygon':
          g.poly(shape.points.flatMap(([x, y]) => [x * W, y * H])).fill(color)
          break
        case 'stroke': {
          const r = shape.radius * H
          const [first, ...rest] = shape.points
          if (!first) break
          if (rest.length === 0) {
            g.circle(first[0] * W, first[1] * H, r).fill(color)
          } else {
            g.moveTo(first[0] * W, first[1] * H)
            for (const [x, y] of rest) g.lineTo(x * W, y * H)
            g.stroke({ width: r * 2, color, cap: 'round', join: 'round' })
          }
          break
        }
      }
    }
    root.addChild(g)
    const feather = mask.feather * H
    if (feather < 0.5) {
      this.renderer.render({ container: root, target, clear: true })
    } else {
      if (!this.scratch || this.scratch.width !== W || this.scratch.height !== H) {
        this.scratch?.destroy(true)
        this.scratch = RenderTexture.create({ width: W, height: H })
      }
      this.renderer.render({ container: root, target: this.scratch, clear: true })
      const blurred = new Sprite(this.scratch)
      blurred.filters = [new BlurFilter({ strength: feather, quality: 6, kernelSize: 15 })]
      const holder = new Container()
      holder.addChild(new Graphics().rect(0, 0, W, H).fill(0x000000), blurred)
      this.renderer.render({ container: holder, target, clear: true })
      holder.destroy({ children: true })
    }
    root.destroy({ children: true })
  }
}
