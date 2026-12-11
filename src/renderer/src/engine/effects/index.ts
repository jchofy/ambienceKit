import type { LayerType } from '@shared/schemas/layers'
import { animate } from './animate'
import { candle } from './candle'
import { colorAdjust } from './colorAdjust'
import { fire } from './fire'
import { glassRain } from './glassRain'
import { light } from './light'
import { lightning } from './lightning'
import { rain } from './rain'
import { smoke } from './smoke'
import { snow } from './snow'
import type { EffectDef } from './types'

/** Shader-driven layer types (image/video are media layers drawn with sprites). */
export const EFFECTS: Partial<Record<LayerType, EffectDef>> = {
  rain,
  snow,
  glassRain,
  fire,
  candle,
  smoke,
  light,
  lightning,
  colorAdjust,
  animate,
}
