import type { RenderHarness } from '../../src/shared/renderHarness'

declare global {
  interface Window {
    harness: RenderHarness
  }
}

export {}
