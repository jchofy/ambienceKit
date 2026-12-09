import { PanelHeader, PhaseNotice } from '@/components/ui/misc'
import { formatDuration } from '@/lib/utils'
import { useProjectStore } from '@/stores/projectStore'

function tickStep(duration: number): number {
  const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800]
  return steps.find((s) => duration / s <= 12) ?? 3600
}

export function TimelinePanel() {
  const project = useProjectStore((s) => s.project)
  if (!project) return null
  const step = tickStep(project.durationSec)
  const ticks = Array.from({ length: Math.floor(project.durationSec / step) + 1 }, (_, i) => i * step)

  return (
    <div className="flex h-full flex-col bg-panel">
      <PanelHeader title="Timeline" />
      <div className="relative h-6 shrink-0 border-b border-border bg-panel-2 ml-40">
        {ticks.map((t) => (
          <div
            key={t}
            className="absolute top-0 h-full border-l border-border-strong pl-1 font-mono text-[9px] leading-6 text-subtle"
            style={{ left: `${(t / project.durationSec) * 100}%` }}
          >
            {formatDuration(t)}
          </div>
        ))}
      </div>
      <div className="min-h-0 flex-1">
        <PhaseNotice phase={4}>Pistas visuales y de audio, keyframes, marcadores y reproducción</PhaseNotice>
      </div>
    </div>
  )
}
