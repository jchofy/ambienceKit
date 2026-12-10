import { z } from 'zod'

export const idSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/, 'Identificador no válido')

/** Path relative to a project or library folder, never absolute and never escaping upward. */
export const relativePathSchema = z
  .string()
  .min(1)
  .max(512)
  .refine((p) => !p.startsWith('/') && !/^[a-zA-Z]:/.test(p) && !p.split(/[\\/]/).includes('..'), {
    message: 'Ruta relativa no válida',
  })
