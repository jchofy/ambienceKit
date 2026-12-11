import { useEffect, useState } from 'react'
import { Toaster } from 'sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Spinner } from '@/components/ui/misc'
import { call, errorMessage } from '@/lib/api'
import { useHotkeys } from '@/lib/hotkeys'
import { Dashboard } from '@/features/dashboard/Dashboard'
import { EditorView } from '@/features/editor/EditorView'
import { SettingsView } from '@/features/settings/SettingsView'
import { useAppStore } from '@/stores/appStore'
import { useJobsStore } from '@/stores/jobsStore'
import { useProjectStore } from '@/stores/projectStore'

export function App() {
  const view = useAppStore((s) => s.view)
  const setView = useAppStore((s) => s.setView)
  const openSettings = useAppStore((s) => s.openSettings)
  const loadSettings = useAppStore((s) => s.loadSettings)
  const [booting, setBooting] = useState(true)
  const [bootError, setBootError] = useState<string | null>(null)

  useHotkeys({ 'mod+,': openSettings })

  useEffect(() => useJobsStore.getState().init(), [])

  // Flush autosave when main is about to close the window.
  useEffect(
    () =>
      window.ambience.on('app:flushRequest', () => {
        void useProjectStore
          .getState()
          .flush()
          .finally(() => void call('app:flushDone'))
      }),
    [],
  )

  useEffect(() => {
    void (async () => {
      try {
        await loadSettings()
        const lastId = await call('projects:lastOpened')
        if (lastId) {
          await useProjectStore.getState().open(lastId)
          if (!useProjectStore.getState().loadError) setView({ name: 'editor', projectId: lastId })
        }
      } catch (error) {
        setBootError(errorMessage(error))
      } finally {
        setBooting(false)
      }
    })()
  }, [loadSettings, setView])

  return (
    <TooltipProvider delayDuration={400}>
      {booting ? (
        <div className="flex h-full items-center justify-center">
          <Spinner />
        </div>
      ) : bootError ? (
        <div className="flex h-full items-center justify-center text-danger">Error al iniciar: {bootError}</div>
      ) : view.name === 'editor' ? (
        <EditorView />
      ) : view.name === 'settings' ? (
        <SettingsView />
      ) : (
        <Dashboard />
      )}
      <Toaster
        theme="dark"
        position="bottom-right"
        toastOptions={{ className: '!bg-panel-2 !border-border-strong !text-fg !text-xs' }}
      />
    </TooltipProvider>
  )
}
