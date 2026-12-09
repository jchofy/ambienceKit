import type { ScenePromptParams } from '@shared/prompts'
import type { JobState } from '@shared/schemas/jobs'
import type { ImageProviderInfo } from '@shared/ipc'
import type { JobManager } from './jobs'
import type { ImageProvider } from './imageProviders/types'
import type { ProjectService } from './projects'

export interface GenerationRequest {
  projectId: string
  providerId: string
  prompt: string
  params?: ScenePromptParams
  variants: number
}

function timestampSlug(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
}

/** Runs ImageProviders as background jobs and stores their results in the project. */
export class ImageGenerationService {
  private providers = new Map<string, ImageProvider>()

  constructor(
    private readonly jobs: JobManager,
    private readonly projects: ProjectService,
  ) {}

  register(provider: ImageProvider): void {
    this.providers.set(provider.id, provider)
  }

  async listProviders(): Promise<ImageProviderInfo[]> {
    return Promise.all(
      [...this.providers.values()].map(async (p) => ({ id: p.id, name: p.name, ...(await p.checkAvailability()) })),
    )
  }

  async start(req: GenerationRequest): Promise<JobState> {
    const provider = this.providers.get(req.providerId)
    if (!provider) throw new Error(`Proveedor desconocido: ${req.providerId}`)
    await this.projects.get(req.projectId) // fail fast if the project is gone
    const title = `Generar ${req.variants} imagen${req.variants > 1 ? 'es' : ''} (${provider.name})`
    return this.jobs.enqueue({ kind: 'image-generation', title, projectId: req.projectId }, async (ctx) => {
      ctx.stage('Comprobando proveedor', null)
      const availability = await provider.checkAvailability()
      if (!availability.available) throw new Error(availability.reason ?? 'Proveedor no disponible')
      ctx.log(`Prompt: ${req.prompt}`)
      const result = await provider.generate({ prompt: req.prompt, variants: req.variants }, ctx)
      ctx.stage('Copiando al proyecto', 0.98)
      const generatedAt = new Date()
      const slug = timestampSlug(generatedAt)
      const added = await this.projects.addImages(
        req.projectId,
        result.images.map((img, i) => ({
          file: img.path,
          source: 'generated' as const,
          fileName: `gen-${slug}-${i + 1}.${img.format === 'jpeg' ? 'jpg' : img.format}`,
          generation: {
            provider: provider.id,
            prompt: req.prompt,
            ...(req.params ? { params: req.params } : {}),
            ...(result.runId ? { runId: result.runId } : {}),
            generatedAt: generatedAt.toISOString(),
            variantIndex: i,
          },
        })),
      )
      for (const f of added.failed) ctx.log(`No se pudo copiar ${f.file}: ${f.error}`, 'warn')
      if (added.imported.length === 0) throw new Error('No se pudo guardar ninguna imagen en el proyecto')
      ctx.setResult(added.imported.map((a) => a.id))
      ctx.log(`${added.imported.length} imagen(es) guardadas en images/original`)
    })
  }
}
