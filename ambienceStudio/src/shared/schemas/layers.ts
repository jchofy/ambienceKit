import { z } from 'zod'
import { idSchema, relativePathSchema } from './project-base'

export const blendModeSchema = z.enum(['normal', 'add', 'screen', 'multiply', 'overlay', 'soft-light', 'lighten', 'darken'])
export type BlendMode = z.infer<typeof blendModeSchema>
export const BLEND_MODE_LABELS: Record<BlendMode, string> = {
  normal: 'Normal',
  add: 'Suma (add)',
  screen: 'Trama (screen)',
  multiply: 'Multiplicar',
  overlay: 'Superponer',
  'soft-light': 'Luz suave',
  lighten: 'Aclarar',
  darken: 'Oscurecer',
}

export const layerTypeSchema = z.enum([
  'image',
  'video',
  'rain',
  'snow',
  'glassRain',
  'fire',
  'candle',
  'smoke',
  'light',
  'lightning',
  'colorAdjust',
  'animate',
  'fireLight',
])
export type LayerType = z.infer<typeof layerTypeSchema>

/**
 * Resolution-independent placement: centre (x, y) and size (width, height) as fractions of the frame,
 * rotation in degrees. Full-frame effects ignore it.
 */
export const transformSchema = z.object({
  x: z.number().min(-10).max(10),
  y: z.number().min(-10).max(10),
  width: z.number().min(0.001).max(20),
  height: z.number().min(0.001).max(20),
  rotation: z.number().min(-360).max(360),
})
export type Transform = z.infer<typeof transformSchema>
export const FULL_FRAME: Transform = { x: 0.5, y: 0.5, width: 1, height: 1, rotation: 0 }

export const paramValueSchema = z.union([z.number(), z.string().max(200), z.boolean()])
export type ParamValue = z.infer<typeof paramValueSchema>

export const layerSchema = z.object({
  id: idSchema,
  name: z.string().min(1).max(120),
  type: layerTypeSchema,
  visible: z.boolean(),
  locked: z.boolean(),
  opacity: z.number().min(0).max(1),
  blendMode: blendModeSchema,
  transform: transformSchema,
  maskId: idSchema.optional(),
  maskInvert: z.boolean().default(false),
  /** Per-layer seed mixed with the project seed: duplicated layers can diverge. */
  seed: z.number().int().min(0).max(0xffffffff),
  params: z.record(z.string(), paramValueSchema),
})
export type Layer = z.infer<typeof layerSchema>

const point = z.tuple([z.number(), z.number()])

/** Mask shapes in normalised frame coordinates (0..1); `op` adds or subtracts coverage. */
export const maskShapeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('rect'), op: z.enum(['add', 'subtract']), x: z.number(), y: z.number(), w: z.number(), h: z.number() }),
  z.object({ type: z.literal('ellipse'), op: z.enum(['add', 'subtract']), cx: z.number(), cy: z.number(), rx: z.number(), ry: z.number() }),
  z.object({ type: z.literal('polygon'), op: z.enum(['add', 'subtract']), points: z.array(point).min(3).max(5000) }),
  /** Brush (add) or eraser (subtract) stroke; radius is a fraction of the frame height. */
  z.object({
    type: z.literal('stroke'),
    op: z.enum(['add', 'subtract']),
    radius: z.number().min(0.0005).max(0.5),
    points: z.array(point).min(1).max(20000),
  }),
])
export type MaskShape = z.infer<typeof maskShapeSchema>

export const maskSchema = z.object({
  id: idSchema,
  name: z.string().min(1).max(120),
  shapes: z.array(maskShapeSchema).max(2000),
  /** Optional imported PNG (luminance × alpha) drawn first, stretched to the frame. */
  rasterRelativePath: relativePathSchema.optional(),
  /** Edge softness as a fraction of the frame height. */
  feather: z.number().min(0).max(0.2),
  invert: z.boolean(),
})
export type Mask = z.infer<typeof maskSchema>
