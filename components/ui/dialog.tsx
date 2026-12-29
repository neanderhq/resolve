"use client"

import { createContext, useContext, useState, type ReactNode } from "react"
import { Dialog } from "radix-ui"
import { X } from "lucide-react"
import { cn } from "../../lib/utils"
import { Button, type ButtonProps } from "./button"

const InWindow = createContext(false)
/** Forms ask this to put their buttons in the window's own footer. */
export const useInWindow = () => useContext(InWindow)

/** A button and the window it opens. `drawer` is for a long form: it floats at the right. */
export function Modal({ label, ariaLabel, icon, look = "secondary", size, title, description, drawer = false, className, disabled, children }: {
  label: ReactNode; ariaLabel?: string; icon?: ReactNode; look?: ButtonProps["variant"] | "row" | "link"; size?: ButtonProps["size"]
  title: string; description?: ReactNode; drawer?: boolean; className?: string; disabled?: boolean; children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        {look === "row" ? <button type="button" data-row-link="" aria-label={ariaLabel} className={className}>{label}</button>
          : look === "link" ? <button type="button" data-text-link="" aria-label={ariaLabel} disabled={disabled} className={cn("relative text-sm max-md:before:absolute max-md:before:-inset-3", className)}>{label}</button>
          : <Button type="button" variant={look} size={size} aria-label={ariaLabel} disabled={disabled} className={className}>{icon}{label}</Button>}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay data-motion="overlay" className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content data-slot="dialog-content" data-drawer={drawer ? "" : undefined} data-motion={drawer ? "drawer" : "dialog"} {...(description ? {} : { "aria-describedby": undefined })}
          style={drawer ? { maxWidth: 600 } : undefined}
          onOpenAutoFocus={event => {
            // Start in the first field. Without one, the window itself takes the keyboard.
            const content = event.currentTarget as HTMLElement
            event.preventDefault()
            ;(content.querySelector<HTMLElement>("[data-window-body] :is(input:not([type=hidden], [type=password], [type=checkbox], [type=file]), select, textarea)") ?? content).focus()
          }}
          className="fixed inset-0 z-50 m-auto flex h-fit max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg flex-col overflow-hidden border border-edge bg-popover text-popover-foreground shadow-xl outline-none">
          <header className="flex shrink-0 items-start gap-4 border-b border-edge py-4 ps-6 pe-4">
            <div className="min-w-0 flex-1">
              <Dialog.Title className="text-base leading-6 font-semibold [overflow-wrap:anywhere]">{title}</Dialog.Title>
              {description && <Dialog.Description className="mt-0.5 text-sm text-muted-foreground">{description}</Dialog.Description>}
            </div>
            <Dialog.Close asChild><Button type="button" variant="ghost" size="icon" aria-label="Close" className="-my-1.5"><X aria-hidden="true" /></Button></Dialog.Close>
          </header>
          <InWindow.Provider value>{children}</InWindow.Provider>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
export function WindowBody({ className, children }: { className?: string; children: ReactNode }) {
  return <div data-window-body="" className={cn("grid min-h-0 flex-1 content-start gap-4 overflow-y-auto overscroll-contain px-6 py-5", className)}>{children}</div>
}
export function WindowFooter({ children }: { children?: ReactNode }) {
  return <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-edge px-6 py-4">
    <Dialog.Close asChild><Button type="button" variant="secondary">Cancel</Button></Dialog.Close>{children}
  </footer>
}
