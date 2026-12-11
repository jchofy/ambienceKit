import {
  Repeat,
  Brush,
  Circle,
  Eraser,
  Expand,
  FlipHorizontal2,
  ImagePlus,
  Lasso,
  Maximize,
  Minus,
  Pause,
  Pentagon,
  Play,
  Plus,
  Scan,
  SkipBack,
  Square,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, WheelEvent } from 'react'
import { toast } from 'sonner'
import { computeLoopPlan, formatLoopLength } from '@shared/engine/loopPlan'
import { projectMediaUrl } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/input'
import { loopSummary } from '@/features/export/ExportDialog'
import { EmptyState, Spinner } from '@/components/ui/misc'
import { Tooltip } from '@/components/ui/tooltip'
import { SceneEngine } from '@/engine/SceneEngine'
import { useHotkeys } from '@/lib/hotkeys'
import { cn } from '@/lib/utils'
import { useEditorStore } from '@/stores/editorStore'
import type { MaskTool } from '@/stores/editorStore'
import { useProjectStore } from '@/stores/projectStore'
import { useTransportStore } from '@/stores/transportStore'
import { useFileDrop } from './AssetPanel'
import { NumberSlider } from './ParamControls'
import { StageOverlay } from './StageOverlay'
import { useImportImages } from './useImportImages'

const MIN_ZOOM = 0.05
const MAX_ZOOM = 8
const SCALES = [0.25, 0.5, 0.75, 1]

function formatTime(t: number): string {
  const m = Math.floor(t / 60)
  const s = t - m * 60
  return `${m}:${s.toFixed(2).padStart(5, '0')}`
}

const MASK_TOOLS: Array<{ tool: MaskTool; label: string; icon: React.ReactNode; key: string }> = [
  { tool: 'rect', label: 'Rectángulo', icon: <Square />, key: 'R' },
  { tool: 'ellipse', label: 'Elipse', icon: <Circle />, key: 'E' },
  { tool: 'polygon', label: 'Polígono (clic por vértice, doble clic o Intro para cerrar)', icon: <Pentagon />, key: 'P' },
  { tool: 'lasso', label: 'Dibujo libre (lazo)', icon: <Lasso />, key: 'L' },
  { tool: 'brush', label: 'Pincel', icon: <Brush />, key: 'B' },
  { tool: 'eraser', label: 'Borrador', icon: <Eraser />, key: 'X' },
]

function MaskToolbar() {
  const project = useProjectStore((s) => s.project)
  const editScene = useProjectStore((s) => s.editScene)
  const { editingMaskId, editMask, maskTool, setMaskTool, brushRadius, setBrushRadius, subtract, setSubtract } = useEditorStore()
  const mask = project?.masks.find((m) => m.id === editingMaskId)
  if (!mask) return null
  const update = (patch: Partial<typeof mask>, coalesce?: string) =>
    editScene((s) => ({ masks: s.masks.map((m) => (m.id === mask.id ? { ...m, ...patch } : m)) }), coalesce)
  return (
    <div className="flex h-9 shrink-0 items-center gap-1 border-b border-accent/40 bg-accent-soft px-2" data-testid="mask-toolbar">
      <Scan className="size-3.5 text-accent" />
      <span className="mr-2 max-w-40 truncate text-[11px] font-medium">{mask.name}</span>
      {MASK_TOOLS.map((t) => (
        <Tooltip key={t.tool} content={t.label} shortcut={t.key}>
          <Button
            size="icon-sm"
            variant={maskTool === t.tool ? 'primary' : 'ghost'}
            aria-label={t.label}
            aria-pressed={maskTool === t.tool}
            onClick={() => setMaskTool(t.tool)}
          >
            {t.icon}
          </Button>
        </Tooltip>
      ))}
      <span className="mx-1 h-4 w-px bg-border" />
      <Tooltip content="Las formas restan en lugar de sumar">
        <label className="flex items-center gap-1 text-[11px] text-muted">
          <input type="checkbox" checked={subtract} onChange={(e) => setSubtract(e.target.checked)} /> Restar
        </label>
      </Tooltip>
      {maskTool === 'brush' || maskTool === 'eraser' ? (
        <div className="ml-2 flex w-44 items-center gap-1 text-[11px] text-muted">
          Tamaño
          <NumberSlider value={brushRadius} min={0.002} max={0.2} step={0.001} onChange={setBrushRadius} />
        </div>
      ) : null}
      <div className="ml-2 flex w-44 items-center gap-1 text-[11px] text-muted">
        Suavizado
        <NumberSlider value={mask.feather} min={0} max={0.1} step={0.001} onChange={(v) => update({ feather: v }, `${mask.id}:feather`)} />
      </div>
      <Tooltip content="Invertir máscara">
        <Button size="icon-sm" variant={mask.invert ? 'primary' : 'ghost'} aria-label="Invertir máscara" onClick={() => update({ invert: !mask.invert })}>
          <FlipHorizontal2 />
        </Button>
      </Tooltip>
      <div className="flex-1" />
      <Button size="sm" variant="primary" onClick={() => editMask(null)}>
        Terminar
      </Button>
    </div>
  )
}

function TransportBar({ fps }: { fps: number | null }) {
  const project = useProjectStore((s) => s.project)
  const { time, playing, toggle, setTime, previewScale, setPreviewScale } = useTransportStore()
  const plan = useMemo(() => (project ? computeLoopPlan(project, project.exportSettings.fps) : null), [project])
  if (!project || !plan) return null
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-t border-border bg-panel-2 px-2">
      <Tooltip content="Ir al inicio" shortcut="Inicio">
        <Button variant="ghost" size="icon-sm" aria-label="Ir al inicio" onClick={() => setTime(0)}>
          <SkipBack />
        </Button>
      </Tooltip>
      <Tooltip content={playing ? 'Pausar' : 'Reproducir'} shortcut="Espacio">
        <Button variant="ghost" size="icon-sm" aria-label={playing ? 'Pausar' : 'Reproducir'} onClick={toggle} data-testid="play-toggle">
          {playing ? <Pause /> : <Play />}
        </Button>
      </Tooltip>
      <span className="w-[120px] font-mono text-[11px] tabular-nums text-fg" data-testid="transport-time">
        {formatTime(time)} <span className="text-subtle">/ {formatTime(plan.seconds)}</span>
      </span>
      <Tooltip content={`Bucle maestro que se exporta y se repite sin corte: ${loopSummary(plan)}`}>
        <span className="flex items-center gap-1 rounded bg-accent/15 px-1.5 py-0.5 text-[10px] text-accent" data-testid="loop-badge">
          <Repeat className="size-3" /> Bucle {formatLoopLength(plan.seconds)}
        </span>
      </Tooltip>
      <input
        type="range"
        min={0}
        max={plan.seconds}
        step={1 / project.fps}
        value={time}
        onChange={(e) => setTime(Number(e.target.value))}
        className="h-1 flex-1 cursor-pointer accent-[var(--color-accent)]"
        aria-label="Posición"
      />
      <Tooltip content="Resolución de previsualización (la exportación usa siempre la resolución final)">
        <NativeSelect className="h-6 w-[130px] text-[11px]" value={previewScale} onChange={(e) => setPreviewScale(Number(e.target.value))} aria-label="Resolución de previsualización">
          {SCALES.map((s) => (
            <option key={s} value={s}>
              {Math.round(s * 100)}% · {Math.round(project.resolution.width * s)}×{Math.round(project.resolution.height * s)}
            </option>
          ))}
        </NativeSelect>
      </Tooltip>
      <span className="w-14 text-right font-mono text-[10px] text-subtle" title="Fotogramas por segundo de la previsualización">
        {fps !== null ? `${fps} fps` : ''}
      </span>
    </div>
  )
}

/**
 * Live preview: hosts the SceneEngine canvas, drives it from the transport clock, and adds zoom/pan,
 * fullscreen, the transform gizmo and the mask editor on top.
 */
export function PreviewPanel() {
  const project = useProjectStore((s) => s.project)
  const editingMaskId = useEditorStore((s) => s.editingMaskId)
  const { time, playing, previewScale } = useTransportStore()
  const importImages = useImportImages()
  const drop = useFileDrop((paths) => void importImages(paths))
  const viewportRef = useRef<HTMLDivElement>(null)
  const canvasHostRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<SceneEngine | null>(null)
  const [engineReady, setEngineReady] = useState(false)
  const [engineError, setEngineError] = useState<string | null>(null)
  const [viewport, setViewport] = useState({ w: 0, h: 0 })
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [fps, setFps] = useState<number | null>(null)
  const dragRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)

  const stageW = project?.resolution.width ?? 1920
  const stageH = project?.resolution.height ?? 1080
  const fitZoom = viewport.w && viewport.h ? Math.min((viewport.w - 32) / stageW, (viewport.h - 32) / stageH) : 0.1
  const scale = zoom === 'fit' ? fitZoom : zoom

  // Engine lifecycle (one per viewer). Each engine owns a fresh canvas: destroying an engine loses its
  // WebGL context, so a canvas must never be reused (React StrictMode mounts effects twice in dev).
  useEffect(() => {
    const host = canvasHostRef.current
    if (!host) return
    let disposed = false
    let engine: SceneEngine | null = null
    SceneEngine.create({ width: 960, height: 540 })
      .then((e) => {
        if (disposed) return e.destroy()
        engine = e
        e.canvas.className = 'block size-full'
        e.canvas.dataset.testid = 'stage-canvas'
        host.appendChild(e.canvas)
        engineRef.current = e
        setEngineReady(true)
      })
      .catch((err: unknown) => setEngineError(err instanceof Error ? err.message : String(err)))
    return () => {
      disposed = true
      engineRef.current = null
      setEngineReady(false)
      engine?.canvas.remove()
      engine?.destroy()
    }
  }, [])

  const renderNow = useCallback(() => {
    const engine = engineRef.current
    const p = useProjectStore.getState().project
    if (!engine || !p) return
    const t = useTransportStore.getState().time
    engine.syncVideosForPreview(t, useTransportStore.getState().playing)
    engine.renderAt(t, { loop: engine.loopPlan?.seconds ?? p.durationSec, debugMaskId: useEditorStore.getState().editingMaskId })
  }, [])

  // Scene, size and resolution updates.
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !project) return
    engine.resize(project.resolution.width * previewScale, project.resolution.height * previewScale)
    engine.setScene(project, (rel) => projectMediaUrl(project.id, rel))
    renderNow()
  }, [engineReady, project, previewScale, renderNow])

  useEffect(() => {
    const engine = engineRef.current
    if (!engine) return
    return engine.onInvalidate(renderNow)
  }, [engineReady, renderNow])

  useEffect(() => {
    if (!playing) renderNow()
  }, [time, playing, editingMaskId, renderNow])

  // Playback loop: advances the explicit simulation clock with real elapsed time, wrapping at the end.
  useEffect(() => {
    if (!playing || !engineReady) {
      setFps(null)
      return
    }
    let raf = 0
    let last = performance.now()
    let frames = 0
    let windowStart = last
    const tick = (now: number) => {
      const p = useProjectStore.getState().project
      if (!p) return
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const store = useTransportStore.getState()
      let t = store.time + dt
      // Play the master loop (what the export repeats), so its seam can be watched in the preview.
      const loop = engineRef.current?.loopPlan?.seconds ?? p.durationSec
      if (t >= loop) t -= loop
      store.setTime(t)
      renderNow()
      frames++
      if (now - windowStart > 1000) {
        setFps(Math.round((frames * 1000) / (now - windowStart)))
        frames = 0
        windowStart = now
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, engineReady, renderNow])

  useLayoutEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setViewport({ w: entry.contentRect.width, h: entry.contentRect.height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const setZoomAround = useCallback(
    (next: number, anchor?: { x: number; y: number }) => {
      const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next))
      if (anchor) {
        const ratio = clamped / scale
        setPan((p) => ({ x: anchor.x - (anchor.x - p.x) * ratio, y: anchor.y - (anchor.y - p.y) * ratio }))
      }
      setZoom(clamped)
    },
    [scale],
  )
  const fit = () => {
    setZoom('fit')
    setPan({ x: 0, y: 0 })
  }
  const actual = () => {
    setZoom(1)
    setPan({ x: 0, y: 0 })
  }
  const fullscreen = () => {
    void viewportRef.current?.requestFullscreen().catch((e: unknown) => toast.error(String(e)))
  }

  useHotkeys({
    'mod+0': fit,
    'mod+1': actual,
    'mod+=': () => setZoomAround(scale * 1.25),
    'mod+-': () => setZoomAround(scale / 1.25),
    f: fullscreen,
    ' ': () => useTransportStore.getState().toggle(),
    home: () => useTransportStore.getState().setTime(0),
    arrowright: () => {
      const p = useProjectStore.getState().project
      if (p) useTransportStore.getState().setTime(Math.min(engineRef.current?.loopPlan?.seconds ?? p.durationSec, useTransportStore.getState().time + 1 / p.fps))
    },
    arrowleft: () => {
      const p = useProjectStore.getState().project
      if (p) useTransportStore.getState().setTime(Math.max(0, useTransportStore.getState().time - 1 / p.fps))
    },
    ...(editingMaskId
      ? Object.fromEntries(MASK_TOOLS.map((t) => [t.key.toLowerCase(), () => useEditorStore.getState().setMaskTool(t.tool)]))
      : {}),
  })

  const onWheel = (e: WheelEvent) => {
    const rect = viewportRef.current?.getBoundingClientRect()
    if (!rect) return
    const anchor = { x: e.clientX - rect.left - rect.width / 2, y: e.clientY - rect.top - rect.height / 2 }
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) setZoomAround(scale * Math.exp(-e.deltaY * 0.0015), anchor)
    else setPan((p) => ({ x: p.x - e.deltaX, y: p.y - e.deltaY }))
  }
  // Pan with the middle button or Alt+drag (left drag is used by the gizmo and mask tools).
  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      e.preventDefault()
      ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
      dragRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y }
    }
  }
  const onPointerMove = (e: ReactPointerEvent) => {
    const d = dragRef.current
    if (d) setPan({ x: d.panX + e.clientX - d.x, y: d.panY + e.clientY - d.y })
  }

  if (!project) return null
  const hasContent = project.backgroundAssetId || project.layers.length > 0

  return (
    <div className="flex h-full flex-col bg-bg">
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-border bg-panel-2 px-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">Visor</span>
        <span className="ml-2 font-mono text-[10px] text-subtle">
          {stageW}×{stageH}
        </span>
        <div className="flex-1" />
        <Tooltip content="Alejar" shortcut="⌘−">
          <Button variant="ghost" size="icon-sm" onClick={() => setZoomAround(scale / 1.25)} aria-label="Alejar">
            <Minus />
          </Button>
        </Tooltip>
        <span className="w-12 text-center font-mono text-[10px] text-muted" data-testid="zoom-level">
          {Math.round(scale * 100)}%
        </span>
        <Tooltip content="Acercar" shortcut="⌘+">
          <Button variant="ghost" size="icon-sm" onClick={() => setZoomAround(scale * 1.25)} aria-label="Acercar">
            <Plus />
          </Button>
        </Tooltip>
        <Tooltip content="Ajustar a la vista" shortcut="⌘0">
          <Button variant="ghost" size="icon-sm" onClick={fit} aria-label="Ajustar">
            <Scan />
          </Button>
        </Tooltip>
        <Tooltip content="Tamaño real (100%)" shortcut="⌘1">
          <Button variant="ghost" size="icon-sm" onClick={actual} aria-label="Tamaño real">
            <Expand />
          </Button>
        </Tooltip>
        <Tooltip content="Pantalla completa" shortcut="F">
          <Button variant="ghost" size="icon-sm" onClick={fullscreen} aria-label="Pantalla completa">
            <Maximize />
          </Button>
        </Tooltip>
      </div>
      <MaskToolbar />
      <div
        ref={viewportRef}
        className={cn('relative min-h-0 flex-1 overflow-hidden bg-[#0a0a0c]', drop.over && 'ring-1 ring-inset ring-accent')}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => (dragRef.current = null)}
        {...drop.props}
      >
        <div
          className="absolute left-1/2 top-1/2 shadow-[0_0_0_1px_var(--color-border-strong)]"
          style={{
            width: stageW,
            height: stageH,
            transform: `translate(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px)) scale(${scale})`,
          }}
        >
          <div ref={canvasHostRef} className="size-full" />
          <StageOverlay width={stageW} height={stageH} zoom={scale} />
        </div>
        {engineError ? (
          <div className="absolute inset-0">
            <EmptyState icon={<Scan />} title="No se pudo iniciar el motor WebGL">
              {engineError}
            </EmptyState>
          </div>
        ) : !engineReady ? (
          <div className="absolute inset-0 flex items-center justify-center">
            <Spinner />
          </div>
        ) : !hasContent ? (
          <div className="pointer-events-none absolute inset-0">
            <EmptyState icon={<ImagePlus />} title="Escena vacía">
              Arrastra una imagen de fondo al visor o añade capas desde el panel Capas.
            </EmptyState>
          </div>
        ) : null}
      </div>
      <TransportBar fps={fps} />
    </div>
  )
}
