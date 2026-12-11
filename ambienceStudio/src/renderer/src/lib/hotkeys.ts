import { useEffect, useRef } from 'react'

export type HotkeyMap = Record<string, (event: KeyboardEvent) => void>

const isMac = navigator.userAgent.includes('Mac')

/** Normalises a keyboard event to "mod+shift+k" form ("mod" = ⌘ on macOS, Ctrl elsewhere). */
export function eventToCombo(e: KeyboardEvent): string {
  const parts: string[] = []
  if (isMac ? e.metaKey : e.ctrlKey) parts.push('mod')
  if (e.altKey) parts.push('alt')
  if (e.shiftKey) parts.push('shift')
  parts.push(e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase())
  return parts.join('+')
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
}

/** Global shortcuts. Shortcuts without a modifier are ignored while typing in a field. */
export function useHotkeys(map: HotkeyMap): void {
  const ref = useRef(map)
  ref.current = map
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const combo = eventToCombo(e)
      const handler = ref.current[combo]
      if (!handler) return
      if (!combo.includes('mod+') && isTyping(e.target)) return
      e.preventDefault()
      handler(e)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
