import { Expand, ImagePlus, Maximize, Minus, Plus, Scan } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, WheelEvent } from 'react'
import { projectMediaUrl } from '@shared/ipc'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/misc'
import { Tooltip } from '@/components/ui/tooltip'
import { useHotkeys } from '@/lib/hotkeys'
import { cn } from '@/lib/utils'
import { useProjectStore } from '@/stores/projectStore'
import { useFileDrop } from './AssetPanel'
import { useImportImages } from './useImportImages'

const MIN_ZOOM = 0.05
const MAX_ZOOM = 8

/**
 * Stage viewer with zoom (wheel / buttons), pan (drag with middle button, Alt or Space) and fullscreen.
 * The stage has the project's output aspect ratio; zoom 1 = one stage pixel per screen pixel.
 */
export function PreviewPanel() {
  const project = useProjectStore((s) => s.project)
  const importImages = useImportImages()
  const drop = useFileDrop((paths) => void importImages(paths))
  const viewportRef = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState({ w: 0, h: 0 })
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [spaceDown, setSpaceDown] = useState(false)
  const dragRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)

  const stageW = project?.resolution.width ?? 1920
  const stageH = project?.resolution.height ?? 1080
  const fitZoom = viewport.w && viewport.h ? Math.min((viewport.w - 32) / stageW, (viewport.h - 32) / stageH) : 0.1
  const scale = zoom === 'fit' ? fitZoom : zoom

  useLayoutEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setViewport({ w: entry.contentRect.width, h: entry.contentRect.height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const down = (e: KeyboardEvent) => e.code === 'Space' && !(e.target instanceof HTMLInputElement) && setSpaceDown(true)
    const up = (e: KeyboardEvent) => e.code === 'Space' && setSpaceDown(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  const setZoomAround = useCallback(
    (next: number, anchor?: { x: number; y: number }) => {
      const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next))
      if (anchor) {
        // Keep the point under the cursor fixed while zooming.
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
  const fullscreen = () => void viewportRef.current?.requestFullscreen()

  useHotkeys({
    'mod+0': fit,
    'mod+1': actual,
    'mod+=': () => setZoomAround(scale * 1.25),
    'mod+-': () => setZoomAround(scale / 1.25),
    f: fullscreen,
  })

  const onWheel = (e: WheelEvent) => {
    const rect = viewportRef.current?.getBoundingClientRect()
    if (!rect) return
    const anchor = { x: e.clientX - rect.left - rect.width / 2, y: e.clientY - rect.top - rect.height / 2 }
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      setZoomAround(scale * Math.exp(-e.deltaY * 0.0015), anchor)
    } else {
      setPan((p) => ({ x: p.x - e.deltaX, y: p.y - e.deltaY }))
    }
  }

  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.button === 1 || e.altKey || spaceDown) {
      e.preventDefault()
      ;(e.target as Element).setPointerCapture(e.pointerId)
      dragRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y }
    }
  }
  const onPointerMove = (e: ReactPointerEvent) => {
    const d = dragRef.current
    if (d) setPan({ x: d.panX + e.clientX - d.x, y: d.panY + e.clientY - d.y })
  }
  const onPointerUp = () => (dragRef.current = null)

  if (!project) return null
  const background = project.assets.find((a) => a.id === project.backgroundAssetId)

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
      <div
        ref={viewportRef}
        className={cn(
          'relative min-h-0 flex-1 overflow-hidden bg-[#0a0a0c]',
          spaceDown && 'cursor-grab',
          drop.over && 'ring-1 ring-inset ring-accent',
        )}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={fit}
        {...drop.props}
      >
        <div
          className="checkerboard absolute left-1/2 top-1/2 shadow-[0_0_0_1px_var(--color-border-strong)]"
          style={{
            width: stageW,
            height: stageH,
            transform: `translate(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px)) scale(${scale})`,
          }}
        >
          {background ? (
            <img
              src={projectMediaUrl(project.id, background.relativePath)}
              alt=""
              draggable={false}
              className="size-full object-cover"
              data-testid="stage-background"
            />
          ) : null}
        </div>
        {!background ? (
          <div className="pointer-events-none absolute inset-0">
            <EmptyState icon={<ImagePlus />} title="Sin imagen de fondo">
              Arrastra una imagen al visor o impórtala desde el panel de recursos.
            </EmptyState>
          </div>
        ) : null}
      </div>
    </div>
  )
}
