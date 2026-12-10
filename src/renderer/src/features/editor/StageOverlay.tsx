import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { LAYER_TYPES } from '@shared/engine/registry'
import type { Layer, MaskShape, Transform } from '@shared/schemas/layers'
import { useEditorStore } from '@/stores/editorStore'
import { useProjectStore } from '@/stores/projectStore'

type Pt = [number, number]

/** Converts a pointer event to normalised stage coordinates (0..1), using the SVG's on-screen box. */
function toStage(e: { clientX: number; clientY: number }, svg: SVGSVGElement): Pt {
  const r = svg.getBoundingClientRect()
  return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]
}

function rotate([x, y]: Pt, deg: number): Pt {
  const a = (deg * Math.PI) / 180
  return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]
}

/** Simplifies a freehand path by dropping points closer than `min` (in normalised units). */
function thin(points: Pt[], min: number): Pt[] {
  const out: Pt[] = []
  for (const p of points) {
    const last = out.at(-1)
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= min) out.push(p)
  }
  return out
}

function shapePath(shape: MaskShape, W: number, H: number): string {
  switch (shape.type) {
    case 'rect':
      return `M${shape.x * W},${shape.y * H}h${shape.w * W}v${shape.h * H}h${-shape.w * W}Z`
    case 'ellipse': {
      const rx = Math.abs(shape.rx * W)
      const ry = Math.abs(shape.ry * H)
      const cx = shape.cx * W
      const cy = shape.cy * H
      return `M${cx - rx},${cy}a${rx},${ry} 0 1,0 ${rx * 2},0a${rx},${ry} 0 1,0 ${-rx * 2},0Z`
    }
    case 'polygon':
      return `M${shape.points.map(([x, y]) => `${x * W},${y * H}`).join('L')}Z`
    case 'stroke':
      return `M${shape.points.map(([x, y]) => `${x * W},${y * H}`).join('L')}`
  }
}

type Drag =
  | { kind: 'move'; start: Pt; orig: Transform }
  | { kind: 'scale'; orig: Transform; corner: Pt }
  | { kind: 'rotate'; orig: Transform }
  | { kind: 'shape'; start: Pt; current: Pt }
  | { kind: 'path'; points: Pt[] }

/**
 * SVG layer over the canvas in project pixel units. Normal mode: transform gizmo for the selected
 * positioned layer (drag = move, corners = scale around the centre, top handle = rotate; Shift keeps
 * the aspect). Mask mode: drawing tools writing normalised shapes into the mask being edited.
 */
export function StageOverlay({ width: W, height: H, zoom }: { width: number; height: number; zoom: number }) {
  const project = useProjectStore((s) => s.project)
  const editScene = useProjectStore((s) => s.editScene)
  const { selection, select, editingMaskId, maskTool, brushRadius, subtract } = useEditorStore()
  const svgRef = useRef<SVGSVGElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [polygon, setPolygon] = useState<Pt[]>([])
  const [hover, setHover] = useState<Pt | null>(null)
  const px = 1 / zoom // one screen pixel in stage units

  const mask = editingMaskId ? project?.masks.find((m) => m.id === editingMaskId) : undefined
  const layer =
    !mask && selection?.type === 'layer' ? project?.layers.find((l) => l.id === selection.id && LAYER_TYPES[l.type].positioned) : undefined

  useEffect(() => setPolygon([]), [editingMaskId, maskTool])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!mask || polygon.length === 0) return
      if (e.key === 'Escape') setPolygon([])
      if (e.key === 'Enter' && polygon.length >= 3) commitShape({ type: 'polygon', op: subtract ? 'subtract' : 'add', points: polygon })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!project) return null

  const commitShape = (shape: MaskShape) => {
    if (!mask) return
    editScene((s) => ({ masks: s.masks.map((m) => (m.id === mask.id ? { ...m, shapes: [...m.shapes, shape] } : m)) }))
    setPolygon([])
  }
  const updateTransform = (l: Layer, t: Transform) =>
    editScene((s) => ({ layers: s.layers.map((x) => (x.id === l.id ? { ...x, transform: t } : x)) }), `${l.id}:gizmo`)

  const contains = (l: Layer, p: Pt): boolean => {
    const t = l.transform
    const local = rotate([(p[0] - t.x) * W, (p[1] - t.y) * H], -t.rotation)
    return Math.abs(local[0]) <= (t.width * W) / 2 && Math.abs(local[1]) <= (t.height * H) / 2
  }
  const hitLayer = (p: Pt): Layer | undefined =>
    [...project.layers].reverse().find((l) => l.visible && !l.locked && LAYER_TYPES[l.type].positioned && contains(l, p))

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || e.altKey) return // Alt/middle drag pans the viewer
    const svg = svgRef.current!
    const p = toStage(e, svg)
    if (mask) {
      e.stopPropagation()
      svg.setPointerCapture(e.pointerId)
      if (maskTool === 'polygon') {
        setPolygon((pts) => [...pts, p])
        return
      }
      if (maskTool === 'rect' || maskTool === 'ellipse') setDrag({ kind: 'shape', start: p, current: p })
      else setDrag({ kind: 'path', points: [p] })
      return
    }
    // Normal mode: pick the topmost positioned layer under the pointer, then start moving it.
    // The selected layer wins inside its own box, even if other layers overlap it.
    const target = layer && !layer.locked && contains(layer, p) ? layer : hitLayer(p)
    if (target) {
      e.stopPropagation()
      svg.setPointerCapture(e.pointerId)
      select({ type: 'layer', id: target.id })
      setDrag({ kind: 'move', start: p, orig: target.transform })
    }
  }

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const p = toStage(e, svgRef.current!)
    setHover(p)
    if (!drag) return
    if (drag.kind === 'shape') setDrag({ ...drag, current: p })
    else if (drag.kind === 'path') setDrag({ ...drag, points: [...drag.points, p] })
    else if (layer) {
      const o = drag.orig
      if (drag.kind === 'move') {
        updateTransform(layer, { ...o, x: o.x + p[0] - drag.start[0], y: o.y + p[1] - drag.start[1] })
      } else if (drag.kind === 'scale') {
        const local = rotate([(p[0] - o.x) * W, (p[1] - o.y) * H], -o.rotation)
        let w = Math.max(4, Math.abs(local[0]) * 2) / W
        let h = Math.max(4, Math.abs(local[1]) * 2) / H
        if (e.shiftKey) {
          const k = Math.max(w / o.width, h / o.height)
          w = o.width * k
          h = o.height * k
        }
        updateTransform(layer, { ...o, width: w, height: h })
      } else if (drag.kind === 'rotate') {
        const ang = (Math.atan2((p[1] - o.y) * H, (p[0] - o.x) * W) * 180) / Math.PI + 90
        const snapped = e.shiftKey ? Math.round(ang / 15) * 15 : ang
        updateTransform(layer, { ...o, rotation: ((snapped + 540) % 360) - 180 })
      }
    }
  }

  const onPointerUp = () => {
    if (!drag) return
    const op = subtract ? 'subtract' : 'add'
    if (drag.kind === 'shape' && mask) {
      const [x0, y0] = drag.start
      const [x1, y1] = drag.current
      if (Math.abs(x1 - x0) > 0.002 && Math.abs(y1 - y0) > 0.002) {
        if (maskTool === 'rect') commitShape({ type: 'rect', op, x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) })
        else commitShape({ type: 'ellipse', op, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, rx: Math.abs(x1 - x0) / 2, ry: Math.abs(y1 - y0) / 2 })
      }
    } else if (drag.kind === 'path' && mask) {
      const pts = thin(drag.points, maskTool === 'lasso' ? 0.002 : brushRadius * 0.25)
      if (maskTool === 'lasso') {
        if (pts.length >= 3) commitShape({ type: 'polygon', op, points: pts })
      } else {
        commitShape({ type: 'stroke', op: maskTool === 'eraser' ? 'subtract' : 'add', radius: brushRadius, points: pts })
      }
    }
    setDrag(null)
  }

  const onDoubleClick = (e: React.MouseEvent) => {
    if (mask && maskTool === 'polygon' && polygon.length >= 3) {
      e.stopPropagation()
      commitShape({ type: 'polygon', op: subtract ? 'subtract' : 'add', points: polygon })
    }
  }

  const stroke = { vectorEffect: 'non-scaling-stroke' as const }
  const t = layer?.transform

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${W} ${H}`}
      className="absolute inset-0 size-full overflow-visible"
      style={{ cursor: mask ? (maskTool === 'brush' || maskTool === 'eraser' ? 'none' : 'crosshair') : undefined }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={() => setHover(null)}
      onDoubleClick={onDoubleClick}
      data-testid="stage-overlay"
    >
      {mask ? (
        <g>
          {mask.shapes.map((s, i) => (
            <path
              key={i}
              d={shapePath(s, W, H)}
              fill="none"
              stroke={s.op === 'add' ? '#a78bfa' : '#f87171'}
              strokeDasharray="5 4"
              strokeWidth={s.type === 'stroke' ? undefined : 1}
              style={s.type === 'stroke' ? { strokeWidth: s.radius * 2 * H, strokeOpacity: 0.25, strokeLinecap: 'round', strokeLinejoin: 'round' } : stroke}
            />
          ))}
          {drag?.kind === 'shape' ? (
            maskTool === 'rect' ? (
              <rect
                x={Math.min(drag.start[0], drag.current[0]) * W}
                y={Math.min(drag.start[1], drag.current[1]) * H}
                width={Math.abs(drag.current[0] - drag.start[0]) * W}
                height={Math.abs(drag.current[1] - drag.start[1]) * H}
                fill="rgba(167,139,250,0.15)"
                stroke="#a78bfa"
                style={stroke}
              />
            ) : (
              <ellipse
                cx={((drag.start[0] + drag.current[0]) / 2) * W}
                cy={((drag.start[1] + drag.current[1]) / 2) * H}
                rx={(Math.abs(drag.current[0] - drag.start[0]) / 2) * W}
                ry={(Math.abs(drag.current[1] - drag.start[1]) / 2) * H}
                fill="rgba(167,139,250,0.15)"
                stroke="#a78bfa"
                style={stroke}
              />
            )
          ) : null}
          {drag?.kind === 'path' ? (
            <path
              d={`M${drag.points.map(([x, y]) => `${x * W},${y * H}`).join('L')}${maskTool === 'lasso' ? 'Z' : ''}`}
              fill={maskTool === 'lasso' ? 'rgba(167,139,250,0.15)' : 'none'}
              stroke={maskTool === 'eraser' ? 'rgba(248,113,113,0.5)' : 'rgba(167,139,250,0.5)'}
              style={maskTool === 'lasso' ? stroke : { strokeWidth: brushRadius * 2 * H, strokeLinecap: 'round', strokeLinejoin: 'round' }}
            />
          ) : null}
          {polygon.length ? (
            <polyline
              points={[...polygon, ...(hover ? [hover] : [])].map(([x, y]) => `${x * W},${y * H}`).join(' ')}
              fill="rgba(167,139,250,0.12)"
              stroke="#a78bfa"
              style={stroke}
            />
          ) : null}
          {polygon.map(([x, y], i) => (
            <circle key={i} cx={x * W} cy={y * H} r={4 * px} fill="#a78bfa" />
          ))}
          {hover && (maskTool === 'brush' || maskTool === 'eraser') ? (
            <circle
              cx={hover[0] * W}
              cy={hover[1] * H}
              r={brushRadius * H}
              fill="none"
              stroke={maskTool === 'eraser' ? '#f87171' : '#e5e7eb'}
              style={stroke}
              pointerEvents="none"
            />
          ) : null}
        </g>
      ) : null}

      {t && layer && !layer.locked ? (
        <g transform={`translate(${t.x * W} ${t.y * H}) rotate(${t.rotation})`} data-testid="gizmo">
          <rect
            x={(-t.width * W) / 2}
            y={(-t.height * H) / 2}
            width={t.width * W}
            height={t.height * H}
            fill="transparent"
            stroke="#a78bfa"
            style={{ ...stroke, cursor: 'move' }}
          />
          <line x1={0} y1={(-t.height * H) / 2} x2={0} y2={(-t.height * H) / 2 - 28 * px} stroke="#a78bfa" style={stroke} />
          <circle
            cx={0}
            cy={(-t.height * H) / 2 - 28 * px}
            r={6 * px}
            fill="#151519"
            stroke="#a78bfa"
            style={{ ...stroke, cursor: 'grab' }}
            onPointerDown={(e) => {
              e.stopPropagation()
              svgRef.current!.setPointerCapture(e.pointerId)
              setDrag({ kind: 'rotate', orig: t })
            }}
          />
          {(
            [
              [-1, -1],
              [1, -1],
              [1, 1],
              [-1, 1],
            ] as Pt[]
          ).map(([sx, sy]) => (
            <rect
              key={`${sx}${sy}`}
              x={(sx * t.width * W) / 2 - 5 * px}
              y={(sy * t.height * H) / 2 - 5 * px}
              width={10 * px}
              height={10 * px}
              fill="#151519"
              stroke="#a78bfa"
              style={{ ...stroke, cursor: sx * sy > 0 ? 'nwse-resize' : 'nesw-resize' }}
              onPointerDown={(e) => {
                e.stopPropagation()
                svgRef.current!.setPointerCapture(e.pointerId)
                setDrag({ kind: 'scale', orig: t, corner: [sx, sy] })
              }}
            />
          ))}
        </g>
      ) : null}
    </svg>
  )
}
