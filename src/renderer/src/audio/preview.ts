import { useEffect } from 'react'
import { computeLoopPlan } from '@shared/engine/loopPlan'
import { useProjectStore } from '@/stores/projectStore'
import { useTransportStore } from '@/stores/transportStore'
import { AudioEngine } from './AudioEngine'

let engine: AudioEngine | null = null

/** The editor's single preview mix (created on first use; Chromium resumes it on the first play click). */
export function getAudioEngine(): AudioEngine {
  engine ??= new AudioEngine()
  return engine
}

/** Keeps the preview mix in step with the project and the transport (play, pause, seek, loop wrap). */
export function useAudioPreview(): void {
  const project = useProjectStore((s) => s.project)
  useEffect(() => {
    if (!project) return
    getAudioEngine().setProject(project, computeLoopPlan(project, project.exportSettings.fps))
  }, [project])

  useEffect(
    () =>
      useTransportStore.subscribe((s, prev) => {
        const e = getAudioEngine()
        if (s.playing && !prev.playing) void e.play(s.time)
        else if (!s.playing && prev.playing) e.pause()
        else if (s.playing && s.time !== prev.time) e.tick(s.time)
      }),
    [],
  )

  // Leaving the project stops its sound.
  useEffect(() => () => engine?.pause(), [project?.id])
}
