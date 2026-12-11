import type { JobContext } from '../jobs'

export interface ImageGenerationRequest {
  prompt: string
  /** Number of distinct variants to produce (1..4). */
  variants: number
  /** Absolute path of an image to edit instead of generating from scratch (sent to the provider as-is). */
  referenceImage?: string
}

export interface GeneratedImageFile {
  /** Absolute path of the provider's output; callers copy it, never move it. */
  path: string
  width: number
  height: number
  format: string
}

export interface ProviderAvailability {
  available: boolean
  reason?: string
}

export interface ImageGenerationResult {
  images: GeneratedImageFile[]
  /** Provider-side identifier of the run (for traceability). */
  runId?: string
}

/** Anything that can turn a prompt into image files. New providers implement this interface. */
export interface ImageProvider {
  readonly id: string
  readonly name: string
  checkAvailability(): Promise<ProviderAvailability>
  generate(request: ImageGenerationRequest, ctx: JobContext): Promise<ImageGenerationResult>
}
