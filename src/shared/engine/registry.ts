import type { BlendMode, Layer, LayerType, ParamValue, Transform } from '../schemas/layers'
import { FULL_FRAME } from '../schemas/layers'

export type ParamDef =
  | { key: string; label: string; kind: 'number'; min: number; max: number; step: number; default: number; unit?: string; hint?: string }
  | { key: string; label: string; kind: 'color'; default: string; hint?: string }
  | { key: string; label: string; kind: 'bool'; default: boolean; hint?: string }
  | { key: string; label: string; kind: 'select'; options: Array<{ value: string; label: string }>; default: string; hint?: string }
  | {
      key: string
      label: string
      kind: 'asset'
      assetKind: 'image' | 'video'
      default: string
      hint?: string
      /** Only fire-lit versions (`litOf`); other asset params never list them. */
      litOnly?: boolean
    }
  | { key: string; label: string; kind: 'layerRef'; layerTypes: LayerType[]; default: string; hint?: string }

export interface LayerTypeDef {
  type: LayerType
  label: string
  /** media = draws an asset; generator = draws from params only; backdrop = processes what is below it. */
  family: 'media' | 'generator' | 'backdrop'
  /** Whether the layer uses its transform (placed in a box) or always covers the frame. */
  positioned: boolean
  defaultBlend: BlendMode
  defaultTransform: Transform
  params: ParamDef[]
  description: string
}

const n = (
  key: string,
  label: string,
  min: number,
  max: number,
  step: number,
  def: number,
  extra: { unit?: string; hint?: string } = {},
): ParamDef => ({ key, label, kind: 'number', min, max, step, default: def, ...extra })

export const LAYER_TYPES: Record<LayerType, LayerTypeDef> = {
  image: {
    type: 'image',
    label: 'Imagen',
    family: 'media',
    positioned: true,
    defaultBlend: 'normal',
    defaultTransform: FULL_FRAME,
    description: 'Imagen de fondo o superpuesta.',
    params: [{ key: 'assetId', label: 'Imagen', kind: 'asset', assetKind: 'image', default: '' }],
  },
  video: {
    type: 'video',
    label: 'Vídeo',
    family: 'media',
    positioned: true,
    defaultBlend: 'screen',
    defaultTransform: { x: 0.5, y: 0.5, width: 0.3, height: 0.3, rotation: 0 },
    description:
      'Clip de vídeo superpuesto. Para fuego real: clip sobre fondo negro, modo Trama, colocado sobre la chimenea apagada. El bucle se funde sin cortes.',
    params: [
      { key: 'assetId', label: 'Vídeo', kind: 'asset', assetKind: 'video', default: '' },
      n('playbackRate', 'Velocidad', 0.25, 2, 0.05, 1),
      n('offset', 'Desfase', 0, 600, 0.1, 0, { unit: 's' }),
      n('blackPoint', 'Punto negro', 0, 0.85, 0.01, 0, {
        hint: 'Oscurece los tonos medios del clip (paredes, ladrillo) para que con Trama solo se vea la llama',
      }),
      n('cropX', 'Recorte: izquierda', 0, 0.95, 0.005, 0),
      n('cropY', 'Recorte: arriba', 0, 0.95, 0.005, 0),
      n('cropW', 'Recorte: ancho', 0.05, 1, 0.005, 1),
      n('cropH', 'Recorte: alto', 0.05, 1, 0.005, 1),
      n('loopFade', 'Fundido de bucle', 0, 5, 0.1, 1.5, {
        unit: 's',
        hint: 'Funde el final del clip con su inicio. Los vídeos importados ya vienen en bucle perfecto y lo ignoran',
      }),
      n('woodDarken', 'Oscurecer madera', 0, 1, 0.01, 0, {
        hint: 'Sólo clips de fuego sobre negro: oscurece los troncos sin tocar las llamas, para igualarlos con la escena',
      }),
      n('soundVolume', 'Volumen del sonido', -60, 12, 0.5, 0, { unit: 'dB', hint: 'Sonido propio del clip (p. ej. el crepitar del fuego), sincronizado con la imagen' }),
      { key: 'soundMuted', label: 'Silenciar sonido', kind: 'bool', default: false, hint: 'Quita el sonido propio del clip' },
    ],
  },
  rain: {
    type: 'rain',
    label: 'Lluvia',
    family: 'generator',
    positioned: false,
    defaultBlend: 'screen',
    defaultTransform: FULL_FRAME,
    description: 'Lluvia en varias capas de profundidad.',
    params: [
      n('intensity', 'Intensidad', 0, 1, 0.01, 0.55),
      n('speed', 'Velocidad', 0.2, 3, 0.05, 1),
      n('angle', 'Dirección', -40, 40, 1, 8, { unit: '°' }),
      n('length', 'Longitud', 0.1, 1, 0.01, 0.5),
      n('dropSize', 'Grosor', 0.2, 3, 0.05, 1),
      n('opacity', 'Opacidad', 0, 1, 0.01, 0.55),
      n('depth', 'Capas de profundidad', 1, 4, 1, 3),
      n('blur', 'Desenfoque', 0, 1, 0.01, 0.4),
      n('variation', 'Variación temporal', 0, 1, 0.01, 0.35, { hint: 'Ráfagas suaves de intensidad' }),
      { key: 'color', label: 'Color', kind: 'color', default: '#c9d6e6' },
    ],
  },
  snow: {
    type: 'snow',
    label: 'Nieve',
    family: 'generator',
    positioned: false,
    defaultBlend: 'screen',
    defaultTransform: FULL_FRAME,
    description: 'Copos con viento, balanceo natural y profundidad.',
    params: [
      n('amount', 'Cantidad', 0, 1, 0.01, 0.5),
      n('size', 'Tamaño', 0.2, 3, 0.05, 1),
      n('speed', 'Velocidad', 0.1, 3, 0.05, 1),
      n('wind', 'Viento', -1, 1, 0.01, 0.15),
      n('sway', 'Balanceo', 0, 1, 0.01, 0.5),
      n('depth', 'Capas de profundidad', 1, 4, 1, 3),
      n('blur', 'Desenfoque', 0, 1, 0.01, 0.5),
      n('opacity', 'Opacidad', 0, 1, 0.01, 0.85),
      { key: 'color', label: 'Color', kind: 'color', default: '#f4f7fb' },
    ],
  },
  glassRain: {
    type: 'glassRain',
    label: 'Lluvia en cristal',
    family: 'backdrop',
    positioned: false,
    defaultBlend: 'normal',
    defaultTransform: FULL_FRAME,
    description: 'Gotas sobre el cristal que refractan y se deslizan. Úsala con una máscara sobre las ventanas.',
    params: [
      n('drops', 'Gotas estáticas', 0, 1, 0.01, 0.55),
      n('sliding', 'Gotas deslizantes', 0, 1, 0.01, 0.45),
      n('speed', 'Velocidad', 0.1, 3, 0.05, 1),
      n('size', 'Tamaño de gota', 0.3, 3, 0.05, 1),
      n('fog', 'Condensación', 0, 1, 0.01, 0.35, { hint: 'Desenfoque del exterior a través del cristal' }),
      n('refraction', 'Refracción', 0, 1, 0.01, 0.6),
      n('trails', 'Estelas', 0, 1, 0.01, 0.6),
    ],
  },
  fire: {
    type: 'fire',
    label: 'Fuego',
    family: 'generator',
    positioned: true,
    defaultBlend: 'screen',
    defaultTransform: { x: 0.5, y: 0.6, width: 0.16, height: 0.22, rotation: 0 },
    description: 'Llamas procedurales con brasas, chispas y resplandor. Colócala dentro de la chimenea.',
    params: [
      n('intensity', 'Intensidad', 0, 1.5, 0.01, 1),
      n('height', 'Altura', 0.2, 1, 0.01, 0.75),
      n('speed', 'Velocidad', 0.2, 3, 0.05, 1),
      n('temperature', 'Temperatura visual', 0, 1, 0.01, 0.5, { hint: 'De brasas rojizas a llama amarilla-blanca' }),
      n('turbulence', 'Variación de llama', 0, 1, 0.01, 0.55),
      n('width', 'Anchura', 0.2, 1, 0.01, 0.75),
      n('embers', 'Brasas', 0, 1, 0.01, 0.6),
      n('sparks', 'Chispas', 0, 1, 0.01, 0.3),
      n('glow', 'Resplandor', 0, 1, 0.01, 0.45),
    ],
  },
  candle: {
    type: 'candle',
    label: 'Llama de vela',
    family: 'generator',
    positioned: true,
    defaultBlend: 'screen',
    defaultTransform: { x: 0.5, y: 0.5, width: 0.03, height: 0.1, rotation: 0 },
    description:
      'Llama de vela procedural, sin mecha, que se mece y parpadea sin pararse y repite exacta en el bucle. Coloca la base de la llama sobre la vela; para varias velas, duplica la capa.',
    params: [
      n('intensity', 'Intensidad', 0, 1.5, 0.01, 1),
      n('speed', 'Velocidad', 0.2, 3, 0.05, 1),
      n('sway', 'Balanceo', 0, 1, 0.01, 0.45, { hint: 'Cuánto se mece la llama, como con una corriente suave' }),
      n('flicker', 'Parpadeo', 0, 1, 0.01, 0.4, { hint: 'Variación de altura y brillo' }),
      n('width', 'Anchura', 0.5, 2, 0.01, 1),
      n('blueBase', 'Base azul', 0, 1, 0.01, 0.5),
      n('glow', 'Resplandor', 0, 1, 0.01, 0.5),
    ],
  },
  smoke: {
    type: 'smoke',
    label: 'Humo / vapor',
    family: 'generator',
    positioned: true,
    defaultBlend: 'screen',
    defaultTransform: { x: 0.5, y: 0.5, width: 0.1, height: 0.25, rotation: 0 },
    description: 'Columna de humo o vapor que asciende desde la base de su caja (p. ej. sobre una taza).',
    params: [
      n('opacity', 'Opacidad', 0, 1, 0.01, 0.35),
      n('speed', 'Velocidad', 0.1, 3, 0.05, 0.8),
      n('direction', 'Dirección (inclinación)', -1, 1, 0.01, 0.1),
      n('dispersion', 'Dispersión', 0, 1, 0.01, 0.5),
      n('turbulence', 'Turbulencia', 0, 1, 0.01, 0.5),
      n('size', 'Tamaño', 0.2, 2, 0.05, 1),
      n('fade', 'Desvanecimiento', 0, 1, 0.01, 0.6),
      { key: 'color', label: 'Color', kind: 'color', default: '#e8e8ea' },
    ],
  },
  light: {
    type: 'light',
    label: 'Luz',
    family: 'generator',
    positioned: true,
    defaultBlend: 'screen',
    defaultTransform: { x: 0.5, y: 0.5, width: 0.45, height: 0.45, rotation: 0 },
    description: 'Gradiente radial cálido o frío con parpadeo suave. En «Luz suave» ilumina los objetos cercanos.',
    params: [
      { key: 'color', label: 'Color', kind: 'color', default: '#ffb066' },
      n('intensity', 'Intensidad', 0, 2, 0.01, 0.6),
      n('falloff', 'Caída', 0.5, 4, 0.05, 1.6),
      n('flicker', 'Parpadeo', 0, 1, 0.01, 0.25),
      n('flickerSpeed', 'Velocidad del parpadeo', 0.1, 4, 0.05, 1),
      {
        key: 'syncWith',
        label: 'Sincronizar con fuego',
        kind: 'layerRef',
        layerTypes: ['fire'],
        default: '',
        hint: 'Usa el mismo parpadeo que la capa de fuego elegida',
      },
    ],
  },
  lightning: {
    type: 'lightning',
    label: 'Relámpagos',
    family: 'generator',
    positioned: false,
    defaultBlend: 'screen',
    defaultTransform: FULL_FRAME,
    description: 'Destellos de tormenta en instantes deterministas. Enmascárala a las ventanas o al cielo.',
    params: [
      n('interval', 'Intervalo medio', 3, 120, 1, 18, { unit: 's' }),
      n('intensity', 'Intensidad', 0, 1.5, 0.01, 0.8),
      n('duration', 'Duración', 0.1, 1, 0.01, 0.35, { unit: 's' }),
      n('probability', 'Probabilidad', 0, 1, 0.01, 0.75),
      { key: 'color', label: 'Color', kind: 'color', default: '#cfd9ff' },
    ],
  },
  animate: {
    type: 'animate',
    label: 'Animar zona',
    family: 'backdrop',
    positioned: false,
    defaultBlend: 'normal',
    defaultTransform: FULL_FRAME,
    description:
      'Anima los píxeles reales de la imagen dentro de una máscara (fuego, vapor, agua ya pintados): flujo, turbulencia y parpadeo. Requiere una máscara.',
    params: [
      n('direction', 'Dirección del flujo', -180, 180, 1, 0, { unit: '°', hint: '0° = hacia arriba' }),
      n('speed', 'Velocidad', 0.05, 3, 0.05, 1),
      n('rise', 'Recorrido', 0, 1.5, 0.01, 0.55, { hint: 'Cuánto se desplaza la textura en cada ciclo' }),
      n('turbulence', 'Turbulencia', 0, 1.5, 0.01, 0.55),
      n('scale', 'Tamaño de la turbulencia', 0.2, 5, 0.05, 1.2),
      n('flicker', 'Parpadeo de brillo', 0, 1, 0.01, 0.4),
      n('glow', 'Resplandor', 0, 1, 0.01, 0.3),
      {
        key: 'key',
        label: 'Animar solo',
        kind: 'select',
        default: 'bright',
        options: [
          { value: 'all', label: 'Toda la máscara' },
          { value: 'bright', label: 'Zonas brillantes (fuego, luces)' },
          { value: 'white', label: 'Zonas blanquecinas (vapor, humo)' },
        ],
        hint: 'Deja quietos troncos, marcos y paredes dentro de la máscara',
      },
      n('keyThreshold', 'Umbral', 0, 1, 0.01, 0.35),
    ],
  },
  fireLight: {
    type: 'fireLight',
    label: 'Luz de chimenea (IA)',
    family: 'backdrop',
    positioned: false,
    defaultBlend: 'normal',
    defaultTransform: FULL_FRAME,
    description:
      'Aplica sobre la escena apagada la luz que el fuego proyecta en la versión encendida generada por IA, y la hace parpadear al ritmo del clip de fuego.',
    params: [
      {
        key: 'litAssetId',
        label: 'Imagen encendida',
        kind: 'asset',
        assetKind: 'image',
        default: '',
        litOnly: true,
        hint: 'Versión del fondo con la chimenea encendida; se crea sola al añadir la capa',
      },
      { key: 'syncWith', label: 'Seguir el clip', kind: 'layerRef', layerTypes: ['video'], default: '', hint: 'Capa de vídeo de fuego cuyo brillo marca el parpadeo' },
      n('intensity', 'Intensidad', 0, 1.5, 0.01, 1),
      n('flicker', 'Parpadeo', 0, 1.5, 0.01, 0.7),
      n('smoothing', 'Suavidad', 0, 1, 0.01, 0.35, { hint: 'Suaviza las variaciones rápidas de brillo' }),
      n('softness', 'Difusión de la luz', 0.005, 0.08, 0.001, 0.025),
    ],
  },
  colorAdjust: {
    type: 'colorAdjust',
    label: 'Ajuste de color',
    family: 'backdrop',
    positioned: false,
    defaultBlend: 'normal',
    defaultTransform: FULL_FRAME,
    description: 'Exposición, contraste, saturación, temperatura, viñeta y grano sobre las capas inferiores.',
    params: [
      n('exposure', 'Exposición', -2, 2, 0.01, 0, { unit: 'EV' }),
      n('contrast', 'Contraste', -1, 1, 0.01, 0),
      n('saturation', 'Saturación', -1, 1, 0.01, 0),
      n('temperature', 'Temperatura', -1, 1, 0.01, 0),
      n('tint', 'Matiz', -1, 1, 0.01, 0),
      n('vignette', 'Viñeta', 0, 1, 0.01, 0),
      n('grain', 'Grano', 0, 1, 0.01, 0),
    ],
  },
}

/** Parameter presets offered as separate entries in the "add layer" menu. */
export const LAYER_PRESETS: Array<{ type: LayerType; label: string; name: string; params: Record<string, ParamValue>; hint: string }> = [
  {
    type: 'animate',
    label: 'Animar fuego de la imagen',
    name: 'Fuego animado',
    hint: 'Hace que las llamas ya pintadas suban y parpadeen. Enmascara la zona del fuego.',
    params: { direction: 0, speed: 1, rise: 0.55, turbulence: 0.55, scale: 1.2, flicker: 0.45, glow: 0.35, key: 'bright', keyThreshold: 0.35 },
  },
  {
    type: 'animate',
    label: 'Animar vapor/humo de la imagen',
    name: 'Vapor animado',
    hint: 'Hace que el vapor o humo ya pintado ascienda y se ondule. Enmascara la columna de vapor.',
    params: { direction: 0, speed: 0.45, rise: 0.9, turbulence: 0.8, scale: 0.8, flicker: 0, glow: 0, key: 'white', keyThreshold: 0.3 },
  },
  {
    type: 'animate',
    label: 'Animar agua de la imagen',
    name: 'Agua animada',
    hint: 'Ondulación suave de reflejos o superficies de agua ya pintadas.',
    params: { direction: 180, speed: 0.25, rise: 0.25, turbulence: 0.35, scale: 2.5, flicker: 0, glow: 0, key: 'all', keyThreshold: 0 },
  },
]

export const LAYER_TYPE_ORDER: LayerType[] = [
  'image',
  'video',
  'rain',
  'glassRain',
  'snow',
  'fire',
  'candle',
  'smoke',
  'light',
  'lightning',
  'colorAdjust',
  'animate',
  'fireLight',
]

export function defaultParams(type: LayerType): Record<string, ParamValue> {
  return Object.fromEntries(LAYER_TYPES[type].params.map((p) => [p.key, p.default]))
}

/** Value of a numeric param, falling back to the registry default if missing or of the wrong type. */
export function numParam(layer: Pick<Layer, 'type' | 'params'>, key: string): number {
  const v = layer.params[key]
  if (typeof v === 'number' && Number.isFinite(v)) return v
  const def = LAYER_TYPES[layer.type].params.find((p) => p.key === key)
  return def && def.kind === 'number' ? def.default : 0
}

export function strParam(layer: Pick<Layer, 'type' | 'params'>, key: string): string {
  const v = layer.params[key]
  if (typeof v === 'string') return v
  const def = LAYER_TYPES[layer.type].params.find((p) => p.key === key)
  return def && typeof def.default === 'string' ? def.default : ''
}

export function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m?.[1]) return [1, 1, 1]
  const v = parseInt(m[1], 16)
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]
}
