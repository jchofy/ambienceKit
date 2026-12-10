// Pixi's CSP-safe code paths (no eval/new Function), required by our strict CSP.
import 'pixi.js/unsafe-eval'
import { Geometry, GlProgram, Mesh, Shader, Texture, UniformGroup } from 'pixi.js'
import type { Renderer, TextureSource , RenderTexture} from 'pixi.js'
import { COMMON, QUAD_VERTEX } from './glsl'

export type UniformType = 'f32' | 'vec2<f32>' | 'vec3<f32>' | 'vec4<f32>' | 'i32'
export type UniformSpec = Record<string, { type: UniformType; value: number | number[] }>

let sharedGeometry: Geometry | null = null
function quadGeometry(): Geometry {
  sharedGeometry ??= new Geometry({
    attributes: { aPosition: [0, 0, 1, 0, 1, 1, 0, 1] },
    indexBuffer: [0, 1, 2, 0, 2, 3],
  })
  return sharedGeometry
}

/**
 * A full-target pass running one fragment shader. The vertex shader writes clip space directly, so the
 * pass always covers its render target regardless of Pixi's projection.
 */
export class QuadPass {
  readonly mesh: Mesh<Geometry, Shader>
  private readonly common: UniformGroup
  private readonly custom: UniformGroup
  private readonly shader: Shader

  constructor(
    name: string,
    fragmentBody: string,
    uniforms: UniformSpec = {},
    textures: string[] = [],
  ) {
    const fragment = `#version 300 es\n${COMMON}\n${textures.map((t) => `uniform sampler2D ${t};`).join('\n')}\n${fragmentBody}`
    this.common = new UniformGroup({
      uFrameSize: { value: [1, 1], type: 'vec2<f32>' },
      uTime: { value: 0, type: 'f32' },
      uLoop: { value: 0, type: 'f32' },
      uSeed: { value: 0, type: 'f32' },
    })
    this.custom = new UniformGroup(
      Object.fromEntries(
        Object.entries(uniforms).map(([k, u]) => [k, { type: u.type, value: Array.isArray(u.value) ? [...u.value] : u.value }]),
      ),
    )
    const resources: Record<string, unknown> = { common: this.common, custom: this.custom }
    for (const t of textures) resources[t] = Texture.WHITE.source
    this.shader = new Shader({
      glProgram: GlProgram.from({
        vertex: `#version 300 es\n${QUAD_VERTEX}`,
        fragment,
        name,
        preferredFragmentPrecision: 'highp',
        preferredVertexPrecision: 'highp',
      }),
      resources,
    })
    this.mesh = new Mesh({ geometry: quadGeometry(), shader: this.shader })
  }

  setFrame(width: number, height: number, time: number, loop: number, seed: number): void {
    const u = this.common.uniforms as Record<string, unknown>
    u.uFrameSize = [width, height]
    u.uTime = time
    u.uLoop = loop
    u.uSeed = seed
  }

  set(name: string, value: number | number[]): void {
    ;(this.custom.uniforms as Record<string, unknown>)[name] = value
  }

  setTexture(name: string, source: TextureSource | Texture): void {
    this.shader.resources[name] = source instanceof Texture ? source.source : source
  }

  render(renderer: Renderer, target: RenderTexture | null, clear = true): void {
    renderer.render({ container: this.mesh, target: target ?? undefined, clear })
  }

  destroy(): void {
    this.mesh.destroy()
    this.shader.destroy()
  }
}
