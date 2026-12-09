import { toast } from 'sonner'
import { errorMessage } from '@/lib/api'
import { useProjectStore } from '@/stores/projectStore'

/** Imports images (dialog when no paths) and reports per-file results as toasts. */
export function useImportImages() {
  const importImages = useProjectStore((s) => s.importImages)
  return async (filePaths?: string[]) => {
    try {
      const result = await importImages(filePaths)
      if (!result) return
      if (result.imported.length) toast.success(`${result.imported.length} imagen(es) importada(s)`)
      for (const f of result.failed) toast.error(`${f.file}: ${f.error}`)
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }
}
