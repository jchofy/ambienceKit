import { CloudRain, FlameKindling, Sparkles, Sun, Droplets, Film, Flame, ImageIcon, Lightbulb, SlidersHorizontal, Snowflake, Wind, Zap } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { LayerType } from '@shared/schemas/layers'

export const LAYER_ICONS: Record<LayerType, LucideIcon> = {
  image: ImageIcon,
  video: Film,
  rain: CloudRain,
  snow: Snowflake,
  glassRain: Droplets,
  fire: Flame,
  candle: FlameKindling,
  smoke: Wind,
  light: Lightbulb,
  lightning: Zap,
  colorAdjust: SlidersHorizontal,
  animate: Sparkles,
  fireLight: Sun,
}
