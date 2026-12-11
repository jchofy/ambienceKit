import { create } from 'zustand'

/** Preview playback clock. Simulation time is explicit; the engine never reads the wall clock. */
interface TransportState {
  time: number
  playing: boolean
  /** Render scale for the preview (fraction of the project resolution). */
  previewScale: number
  setTime: (t: number) => void
  setPlaying: (playing: boolean) => void
  toggle: () => void
  setPreviewScale: (scale: number) => void
}

export const useTransportStore = create<TransportState>((set, get) => ({
  time: 0,
  playing: false,
  previewScale: 0.5,
  setTime: (time) => set({ time: Math.max(0, time) }),
  setPlaying: (playing) => set({ playing }),
  toggle: () => set({ playing: !get().playing }),
  setPreviewScale: (previewScale) => set({ previewScale }),
}))
