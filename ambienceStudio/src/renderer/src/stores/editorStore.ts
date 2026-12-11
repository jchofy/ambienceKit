import { create } from 'zustand'

export type Selection =
  | { type: 'asset'; id: string }
  | { type: 'library'; id: string }
  | { type: 'layer'; id: string }
  | { type: 'mask'; id: string }
  | { type: 'audioTrack'; id: string }
  | { type: 'background' }
  | null

export type MaskTool = 'rect' | 'ellipse' | 'polygon' | 'lasso' | 'brush' | 'eraser'

interface EditorState {
  selection: Selection
  /** Mask currently being drawn in the viewer (null = normal mode). */
  editingMaskId: string | null
  maskTool: MaskTool
  /** Brush radius as a fraction of the frame height. */
  brushRadius: number
  /** When true, shape tools subtract instead of add. */
  subtract: boolean
  select: (selection: Selection) => void
  editMask: (id: string | null) => void
  setMaskTool: (tool: MaskTool) => void
  setBrushRadius: (r: number) => void
  setSubtract: (v: boolean) => void
}

export const useEditorStore = create<EditorState>((set) => ({
  selection: null,
  editingMaskId: null,
  maskTool: 'rect',
  brushRadius: 0.02,
  subtract: false,
  select: (selection) => set({ selection }),
  editMask: (editingMaskId) =>
    set((s) => ({ editingMaskId, selection: editingMaskId ? { type: 'mask', id: editingMaskId } : s.selection })),
  setMaskTool: (maskTool) => set({ maskTool }),
  setBrushRadius: (brushRadius) => set({ brushRadius: Math.min(0.3, Math.max(0.002, brushRadius)) }),
  setSubtract: (subtract) => set({ subtract }),
}))
