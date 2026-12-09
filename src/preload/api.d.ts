import type { AmbienceApi } from '../shared/ipc'

declare global {
  interface Window {
    ambience: AmbienceApi
  }
}

export {}
