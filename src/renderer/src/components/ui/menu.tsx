import { ContextMenu as CM, DropdownMenu as DM } from 'radix-ui'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

const menuContent = 'z-50 min-w-[180px] rounded-md border border-border-strong bg-panel-2 p-1 text-xs shadow-xl'
const menuItem =
  'flex h-7 cursor-default items-center gap-2 rounded px-2 outline-none data-[highlighted]:bg-accent-soft data-[highlighted]:text-fg data-[disabled]:opacity-40 [&_svg]:size-3.5 text-fg'

export interface MenuEntry {
  label: string
  icon?: ReactNode
  shortcut?: string
  danger?: boolean
  disabled?: boolean
  onSelect: () => void
}
export type MenuItems = Array<MenuEntry | 'separator'>

function Items({ items, kind }: { items: MenuItems; kind: 'context' | 'dropdown' }) {
  const Item = kind === 'context' ? CM.Item : DM.Item
  const Sep = kind === 'context' ? CM.Separator : DM.Separator
  return (
    <>
      {items.map((item, i) =>
        item === 'separator' ? (
          <Sep key={`sep-${i}`} className="my-1 h-px bg-border" />
        ) : (
          <Item
            key={item.label}
            disabled={item.disabled}
            onSelect={item.onSelect}
            className={cn(menuItem, item.danger && 'text-danger data-[highlighted]:bg-danger/15 data-[highlighted]:text-danger')}
          >
            {item.icon}
            <span className="flex-1">{item.label}</span>
            {item.shortcut ? <span className="font-mono text-[10px] text-subtle">{item.shortcut}</span> : null}
          </Item>
        ),
      )}
    </>
  )
}

export function ContextMenu({ items, children }: { items: MenuItems; children: ReactNode }) {
  return (
    <CM.Root>
      <CM.Trigger asChild>{children}</CM.Trigger>
      <CM.Portal>
        <CM.Content className={menuContent}>
          <Items items={items} kind="context" />
        </CM.Content>
      </CM.Portal>
    </CM.Root>
  )
}

export function DropdownMenu({ items, children, align = 'end' }: { items: MenuItems; children: ReactNode; align?: 'start' | 'end' }) {
  return (
    <DM.Root>
      <DM.Trigger asChild>{children}</DM.Trigger>
      <DM.Portal>
        <DM.Content align={align} sideOffset={4} className={menuContent}>
          <Items items={items} kind="dropdown" />
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  )
}
