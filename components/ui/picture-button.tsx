"use client"

import { useState, type ComponentProps, type ReactNode, type Ref } from "react"
import { DropdownMenu as Menu, Tooltip } from "radix-ui"
import { Camera, LoaderCircle } from "lucide-react"
import { menuPanel } from "./row-menu"

/** A picture that is changed by pressing it. With `menu` a press shows those choices, without it the press runs `onPress`. */
export function PictureButton({ ref, label, busy, menu, onPress, children, ...props }: Omit<ComponentProps<"button">, "ref"> & {
  ref?: Ref<HTMLButtonElement>; label: string; busy: boolean; menu?: ReactNode; onPress: () => void
}) {
  const [open, setOpen] = useState(false)
  // It stays focusable while it saves, so the keyboard keeps its place.
  const button = (
    <button {...props} ref={ref} type="button" data-picture-button="" aria-label={label} aria-disabled={busy || undefined} aria-busy={busy || undefined} onClick={menu || busy ? undefined : onPress}>
      {children}
      <span data-picture-layer="" aria-hidden="true">{busy ? <LoaderCircle data-loader="spin" /> : <Camera />}</span>
      <span data-picture-badge="" aria-hidden="true"><Camera /></span>
    </button>
  )
  const hint = (trigger: ReactNode) => (
    <Tooltip.Root>
      <Tooltip.Trigger asChild onFocus={event => { if (!event.currentTarget.matches(":focus-visible")) event.preventDefault() }}>{trigger}</Tooltip.Trigger>
      {!open && <Tooltip.Portal><Tooltip.Content data-side-hint="" side="top" sideOffset={8}>{label}</Tooltip.Content></Tooltip.Portal>}
    </Tooltip.Root>
  )
  if (!menu) return hint(button)
  return (
    <Menu.Root modal={false} open={open} onOpenChange={next => setOpen(next && !busy)}>
      {hint(<Menu.Trigger asChild>{button}</Menu.Trigger>)}
      <Menu.Portal><Menu.Content data-motion="popup" align="end" sideOffset={6} collisionPadding={12} className={menuPanel}>{menu}</Menu.Content></Menu.Portal>
    </Menu.Root>
  )
}
