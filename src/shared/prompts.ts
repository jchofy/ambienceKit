import { z } from 'zod'

export const scenePromptParamsSchema = z.object({
  theme: z.string().max(300).default(''),
  style: z.string().max(200).default(''),
  location: z.string().max(300).default(''),
  timeOfDay: z.string().max(100).default(''),
  weather: z.string().max(100).default(''),
  lighting: z.string().max(300).default(''),
  objects: z.string().max(600).default(''),
  composition: z.string().max(300).default(''),
  realism: z.enum(['photorealistic', 'cinematic', 'stylized']).default('photorealistic'),
  /** empty = unlit firebox ready for real fire footage; burning = painted fire; none = no fireplace clause. */
  fireplace: z.enum(['none', 'empty', 'burning']).default('none'),
  /** Keep steam/smoke out of the picture so it can be added as an effect without doubling. */
  noBakedSteam: z.boolean().default(true),
  /** Candles keep their glow but have no flame or wick: animated candle-flame clips go on top. */
  candlesReadyForFlames: z.boolean().default(true),
  custom: z.string().max(2000).default(''),
})
export type ScenePromptParams = z.infer<typeof scenePromptParamsSchema>

export const TIME_OF_DAY_OPTIONS = ['dawn', 'morning', 'midday', 'golden hour', 'dusk', 'blue hour', 'night', 'late night']
export const WEATHER_OPTIONS = ['clear', 'light rain', 'heavy rain', 'thunderstorm', 'snowfall', 'blizzard', 'fog', 'overcast', 'windy']
export const STYLE_OPTIONS = [
  'cozy interior photography',
  'architectural photography',
  'landscape photography',
  'cinematic film still',
  'sci-fi concept photography',
]
export const FIREPLACE_LABELS: Record<ScenePromptParams['fireplace'], string> = {
  none: 'No aplica',
  empty: 'Apagada y vacía (lista para fuego real)',
  burning: 'Encendida (fuego pintado)',
}

const FIREPLACE_TEXT: Record<ScenePromptParams['fireplace'], string> = {
  none: '',
  empty:
    'The fireplace is unlit and its firebox is completely empty: no logs, no firewood, no grate, no andirons, no ashes and nothing else inside, only a dark soot-blackened back wall and floor, with no flames, no embers and no glow, leaving a clean dark opening where real fire footage will be composited later. No firewood stacked anywhere near the fireplace. The room is still warmly lit by lamps and candles.',
  burning: 'The fireplace has a natural, calm burning fire.',
}

const NO_STEAM_TEXT =
  'No visible steam, smoke, vapour or mist rising from cups, kettles, candles or anywhere else (these will be animated later).'

const CANDLES_READY_TEXT =
  'Any candles in the scene are shown with the warm, flickering-looking candlelight they cast on nearby surfaces, as if lit, but with NO flame and NO visible wick: the top of each candle is a clean, slightly melted wax surface, so real candle-flame footage can be composited exactly on top later.'

/**
 * Edit applied to the unlit scene to get the light a fire casts (used by «Luz de chimenea»). Verified with Codex:
 * the framing stays aligned, and only the light ratio lit/unlit is used, never the painted flames.
 */
export const FIRE_LIT_EDIT_PROMPT =
  'Keep the exact same composition, camera, framing, objects, decorations, lamps, candles and all details identical. ' +
  'The only change: light a calm, natural wood fire inside the fireplace (a few burning logs with gentle flames), and let ' +
  'its warm orange flickering firelight realistically illuminate the inside of the firebox, the fireplace surround and ' +
  'hearth, the floor in front of it, the rug and the nearby furniture, with a clearly visible warm glow that falls off ' +
  'naturally with distance. Do not change anything else.'

export const REALISM_LABELS: Record<ScenePromptParams['realism'], string> = {
  photorealistic: 'Fotorrealista',
  cinematic: 'Cinematográfico',
  stylized: 'Estilizado',
}

const REALISM_TEXT: Record<ScenePromptParams['realism'], string> = {
  photorealistic:
    'Ultra photorealistic photograph, natural materials and textures, physically plausible light, shot on a full-frame camera with a 24-35mm lens, sharp focus throughout, high dynamic range',
  cinematic: 'Cinematic photorealistic film still, subtle film grain, rich but natural color grading, anamorphic look',
  stylized: 'Painterly yet believable illustration with realistic lighting and depth',
}

/**
 * Constraints that keep generated scenes usable as animated ambience backgrounds:
 * locked-off camera, clean areas for effects, no elements that look wrong when frozen.
 */
/** Aesthetic direction shared by every scene: these videos are meant to be looked at calmly for hours. */
export const RELAXING_AESTHETIC =
  'The mood is serene, cozy and deeply relaxing, the kind of place you want to look at for hours: soft, warm, gentle light with smooth falloff and delicate contrast, no harsh highlights or deep crushed shadows, a harmonious limited colour palette, an uncluttered and tidy space with a few well-chosen objects, generous breathing room, clear calm focal points and an elegant, balanced, magazine-quality interior composition.'

export const SCENE_CONSTRAINTS = [
  'Wide horizontal 16:9 landscape composition',
  'static locked-off camera at eye level, no tilt, no fisheye distortion',
  'no people, no animals, no faces, no hands',
  'no text, no letters, no signage, no logos, no watermark, no signature, no frame or border',
  'no motion blur and no frozen splashes, falling drops or flying particles baked into the image',
  'clean, unobstructed window panes, flames and light sources so they can be animated later',
  'coherent perspective, straight architectural lines, no duplicated or melted objects',
]

export function buildScenePrompt(params: ScenePromptParams): string {
  const p = scenePromptParamsSchema.parse(params)
  const subject = [p.theme, p.location && `located ${p.location}`].filter(Boolean).join(', ')
  const parts = [
    `${REALISM_TEXT[p.realism]}.`,
    subject && `Scene: ${subject}.`,
    p.style && `Style: ${p.style}.`,
    [p.timeOfDay && `Time of day: ${p.timeOfDay}`, p.weather && `weather: ${p.weather}`].filter(Boolean).join(', ') + '.',
    p.lighting && `Lighting: ${p.lighting}.`,
    p.objects && `Include: ${p.objects}.`,
    p.composition && `Composition: ${p.composition}.`,
    RELAXING_AESTHETIC,
    FIREPLACE_TEXT[p.fireplace],
    p.noBakedSteam ? NO_STEAM_TEXT : '',
    p.candlesReadyForFlames ? CANDLES_READY_TEXT : '',
    p.custom && p.custom.trim(),
    `Requirements: ${SCENE_CONSTRAINTS.join('; ')}.`,
  ]
  return parts
    .filter((x): x is string => typeof x === 'string' && x.trim() !== '' && x.trim() !== '.')
    .join(' ')
}

export interface ScenePreset {
  id: string
  name: string
  params: ScenePromptParams
}

const base = (p: Partial<ScenePromptParams>): ScenePromptParams => scenePromptParamsSchema.parse(p)

export const SCENE_PRESETS: ScenePreset[] = [
  {
    id: 'rainy-forest-cabin',
    name: 'Cabaña en un bosque lluvioso',
    params: base({
      theme: 'cozy wooden cabin interior with a large window overlooking a dense pine forest',
      style: 'cozy interior photography',
      location: 'deep in a temperate rainforest',
      timeOfDay: 'night',
      weather: 'heavy rain',
      lighting: 'warm amber table lamps and candles inside, cold blue moonlight outside',
      objects: 'stone fireplace, armchair with knitted blanket, a mug of tea on a wooden table, bookshelves',
      fireplace: 'empty',
      composition: 'window on one side, fireplace on the other, balanced and calm',
    }),
  },
  {
    id: 'snowy-cabin',
    name: 'Cabaña nevada',
    params: base({
      theme: 'rustic log cabin living room with a panoramic window showing snowy mountains',
      style: 'cozy interior photography',
      location: 'in the alpine mountains in winter',
      timeOfDay: 'blue hour',
      weather: 'snowfall',
      lighting: 'warm amber interior light, soft blue snowy light outside',
      objects: 'stone fireplace, sheepskin rug, wooden beams, candles, a cup of hot cocoa',
      fireplace: 'empty',
      composition: 'large window centered, fireplace on the right',
    }),
  },
  {
    id: 'cyberpunk-apartment',
    name: 'Apartamento cyberpunk',
    params: base({
      theme: 'small high-rise apartment with floor-to-ceiling windows over a futuristic megacity',
      style: 'cinematic film still',
      location: 'in a dense neon-lit city',
      timeOfDay: 'late night',
      weather: 'light rain',
      lighting: 'magenta and cyan neon glow from outside, dim warm desk lamp inside',
      objects: 'desk with plants, vinyl records, cushions on the floor, distant skyscrapers with blurred neon signs without readable text',
      composition: 'window wall dominant, interior silhouette in the foreground',
      realism: 'cinematic',
    }),
  },
  {
    id: 'space-station',
    name: 'Estación espacial',
    params: base({
      theme: 'quiet observation deck of an orbital space station with a huge curved window',
      style: 'sci-fi concept photography',
      location: 'in orbit above a planet',
      timeOfDay: 'night',
      lighting: 'soft cool ambient panels, faint warm accent lights, planet glow',
      objects: 'comfortable seats, small plants, clean metallic surfaces, view of stars and the curve of a planet',
      composition: 'symmetrical, window filling the upper half',
    }),
  },
  {
    id: 'medieval-tavern',
    name: 'Taberna medieval',
    params: base({
      theme: 'empty medieval tavern interior with heavy wooden tables and stone walls',
      style: 'cinematic film still',
      location: 'in a village in the countryside',
      timeOfDay: 'night',
      weather: 'light rain',
      lighting: 'candles and oil lanterns, deep warm shadows',
      objects: 'big stone hearth fireplace, wooden barrels, tankards, candles, a small leaded-glass window',
      fireplace: 'empty',
      composition: 'hearth as focal point, room receding into shadow',
      realism: 'cinematic',
    }),
  },
  {
    id: 'japanese-garden',
    name: 'Jardín japonés',
    params: base({
      theme: 'traditional Japanese garden with a koi pond, stone lanterns and a small wooden bridge',
      style: 'landscape photography',
      location: 'in Kyoto',
      timeOfDay: 'morning',
      weather: 'fog',
      lighting: 'soft diffused morning light through mist',
      objects: 'maple trees, moss, stepping stones, still pond surface, stone lantern',
      composition: 'pond in the lower third, bridge in the middle ground',
    }),
  },
  {
    id: 'tropical-beach',
    name: 'Playa tropical',
    params: base({
      theme: 'calm tropical beach with turquoise water and palm trees',
      style: 'landscape photography',
      location: 'on a remote island',
      timeOfDay: 'golden hour',
      weather: 'clear',
      lighting: 'warm low sun, gentle highlights on the water',
      objects: 'palm trees, white sand, soft waves, distant horizon',
      composition: 'horizon in the upper third, wide open sea',
    }),
  },
  {
    id: 'seaside-room',
    name: 'Habitación junto al mar',
    params: base({
      theme: 'minimalist bedroom with large open windows facing the ocean',
      style: 'cozy interior photography',
      location: 'on a cliff by the sea',
      timeOfDay: 'dusk',
      weather: 'overcast',
      lighting: 'soft natural twilight, a small warm bedside lamp',
      objects: 'linen bed, sheer curtains, wooden floor, plants, view of the waves',
      composition: 'window centered, bed in the foreground on one side',
    }),
  },
  {
    id: 'ancient-library',
    name: 'Biblioteca antigua',
    params: base({
      theme: 'grand ancient library with tall bookshelves and a reading desk',
      style: 'cinematic film still',
      location: 'inside an old university',
      timeOfDay: 'night',
      weather: 'thunderstorm',
      lighting: 'green banker lamps, candles, faint storm light from arched windows',
      objects: 'leather armchair, stacks of old books, globe, stone fireplace, tall arched windows',
      fireplace: 'empty',
      composition: 'deep perspective along the shelves, desk in the foreground',
      realism: 'cinematic',
    }),
  },
  {
    id: 'night-cafe',
    name: 'Cafetería nocturna',
    params: base({
      theme: 'cozy empty café interior seen from inside next to a large street-facing window',
      style: 'cinematic film still',
      location: 'on a quiet city street',
      timeOfDay: 'late night',
      weather: 'light rain',
      lighting: 'warm pendant lights inside, reflections of streetlights on the wet street',
      objects: 'wooden counter, espresso machine, a coffee cup on a table, plants',
      composition: 'window on the left, counter receding on the right',
    }),
  },
  {
    id: 'magic-forest',
    name: 'Bosque mágico',
    params: base({
      theme: 'enchanted old-growth forest clearing with a small stream',
      style: 'landscape photography',
      location: 'in an ancient mossy forest',
      timeOfDay: 'dusk',
      weather: 'fog',
      lighting: 'soft volumetric light rays, faint bioluminescent glow on mushrooms',
      objects: 'giant mossy trees, ferns, glowing mushrooms, still stream',
      composition: 'stream leading into the depth of the clearing',
      realism: 'cinematic',
    }),
  },
  {
    id: 'storm-mansion',
    name: 'Mansión durante una tormenta',
    params: base({
      theme: 'Victorian mansion drawing room with tall windows during a storm',
      style: 'cinematic film still',
      location: 'on a lonely hill',
      timeOfDay: 'night',
      weather: 'thunderstorm',
      lighting: 'candelabras and lamps, cold storm light through the windows',
      objects: 'marble fireplace, velvet armchairs, grand piano, heavy curtains, tall windows',
      fireplace: 'empty',
      composition: 'windows at the back, fireplace on the side',
      realism: 'cinematic',
    }),
  },
]
