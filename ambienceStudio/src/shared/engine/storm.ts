import { hash01, snapPeriod } from './random'

export interface StormParams {
  /** Average seconds between possible flashes. */
  interval: number
  duration: number
  probability: number
  seed: number
}

export interface StormEvent {
  time: number
  strength: number
  double: boolean
}

function eventForSlot(slot: number, interval: number, p: StormParams): StormEvent | null {
  if (hash01(p.seed, slot, 1) > p.probability) return null
  const margin = Math.min(interval * 0.5, p.duration * 2)
  return {
    time: slot * interval + hash01(p.seed, slot, 2) * Math.max(0, interval - margin),
    strength: 0.55 + 0.45 * hash01(p.seed, slot, 3),
    double: hash01(p.seed, slot, 4) < 0.45,
  }
}

/** Flash envelope: fast attack, exponential decay, optional second strike. */
function envelope(dt: number, ev: StormEvent, duration: number, seed: number, slot: number): number {
  if (dt < 0 || dt > duration * 3) return 0
  const pulse = (x: number) => (x < 0 ? 0 : Math.min(1, x / 0.025) * Math.exp(-x / (duration * 0.35)))
  let v = pulse(dt)
  if (ev.double) v = Math.max(v, 0.8 * pulse(dt - (0.09 + 0.1 * hash01(seed, slot, 5))))
  return v * ev.strength
}

/**
 * Lightning brightness at time t (0..~1). Pure and deterministic: the same schedule drives the visual
 * flashes and, later, synchronised thunder. With `loop` > 0 the schedule repeats exactly every `loop` seconds.
 */
export function stormBrightness(t: number, p: StormParams, loop = 0): number {
  const interval = snapPeriod(Math.max(1, p.interval), loop)
  const slots = loop > 0 ? Math.round(loop / interval) : 0
  const local = loop > 0 ? ((t % loop) + loop) % loop : t
  const k = Math.floor(local / interval)
  let value = 0
  for (const s of [k - 1, k]) {
    const wrapped = slots ? ((s % slots) + slots) % slots : s
    const shift = slots ? (s - wrapped) * interval : 0
    const ev = eventForSlot(wrapped, interval, p)
    if (!ev) continue
    value = Math.max(value, envelope(local - (ev.time + shift), ev, p.duration, p.seed, wrapped))
  }
  return value
}

/** Lists flash events in [from, to) (used for thunder scheduling in the audio mixer). */
export function stormEvents(from: number, to: number, p: StormParams, loop = 0): StormEvent[] {
  const interval = snapPeriod(Math.max(1, p.interval), loop)
  const slots = loop > 0 ? Math.round(loop / interval) : 0
  const out: StormEvent[] = []
  for (let s = Math.floor(from / interval) - 1; s <= Math.floor(to / interval); s++) {
    const wrapped = slots ? ((s % slots) + slots) % slots : s
    const ev = eventForSlot(wrapped, interval, p)
    if (!ev) continue
    const time = ev.time + (s - wrapped) * interval
    if (time >= from && time < to) out.push({ ...ev, time })
  }
  return out
}
