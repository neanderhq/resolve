"use client"

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { useSearchParams } from "next/navigation"
import { AlertDialog, Dialog } from "radix-ui"
import { X } from "lucide-react"
import { cn } from "../../lib/utils"
import { Button, type ButtonProps } from "./button"

const OpenWindow = createContext<{ saved: (close: boolean) => void } | null>(null)
/** A form tells the window around it that everything typed so far is saved. */
export const useWindow = () => useContext(OpenWindow)

// Which window the address asks for. The address bar itself is the truth: after a save followed by Back,
// the router can be late with its own copy, and the same window would not open a second time.
const moved = "app:open-window"
const watchAddress = (listener: () => void) => {
  window.addEventListener("popstate", listener); window.addEventListener(moved, listener)
  return () => { window.removeEventListener("popstate", listener); window.removeEventListener(moved, listener) }
}
const go = (how: "pushState" | "replaceState", url: URL) => { window.history[how](null, "", url); window.dispatchEvent(new Event(moved)) }

/** A button and the window it opens. `drawer` floats at the right, for creating and for short records.
 *  `at` gives the window its own address, so a link or a reload opens it again and Back closes it. */
export function Modal({ label, ariaLabel, icon, look = "secondary", size, title, description, drawer = false, at, className, disabled, children }: {
  label: ReactNode; ariaLabel?: string; icon?: ReactNode; look?: ButtonProps["variant"] | "row" | "link"; size?: ButtonProps["size"]
  title: string; description?: ReactNode; drawer?: boolean; at?: string; className?: string; disabled?: boolean; children: ReactNode
}) {
  const search = useSearchParams(), wanted = useSyncExternalStore(watchAddress, () => new URLSearchParams(window.location.search).get("open"), () => search.get("open"))
  const [local, setLocal] = useState(false), [asking, setAsking] = useState(false)
  const addressed = at !== undefined && wanted === at, open = at === undefined ? local : addressed || asking
  const typed = useRef(false), pushed = useRef(false)
  const address = () => { const url = new URL(window.location.href); url.searchParams.set("open", at!); return url }
  function show() {
    typed.current = false
    if (at === undefined) return setLocal(true)
    pushed.current = true
    go("pushState", address())
  }
  function close() {
    typed.current = false; setAsking(false)
    if (at === undefined) return setLocal(false)
    if (!addressed) return
    if (pushed.current) { pushed.current = false; return window.history.back() }
    const url = new URL(window.location.href); url.searchParams.delete("open"); go("replaceState", url)
  }
  const leave = () => { if (typed.current) setAsking(true); else close() }
  // The Back button closes the window too, and asks the same question first.
  const was = useRef(addressed)
  useEffect(() => {
    if (was.current && !addressed && typed.current) { pushed.current = true; go("pushState", address()); setAsking(true) }
    was.current = addressed
  })
  const enter = () => { typed.current = true }
  return (
    <Dialog.Root open={open} onOpenChange={next => { if (next) show(); else leave() }}>
      <Dialog.Trigger asChild>
        {look === "row" ? <button type="button" data-row-link="" aria-label={ariaLabel} className={className}>{label}</button>
          : look === "link" ? <button type="button" data-text-link="" aria-label={ariaLabel} disabled={disabled} className={cn("relative text-sm max-md:before:absolute max-md:before:-inset-3", className)}>{label}</button>
          : <Button type="button" variant={look} size={size} aria-label={ariaLabel} disabled={disabled} className={className}>{icon}{label}</Button>}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay data-motion="overlay" className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content data-slot="dialog-content" data-drawer={drawer ? "" : undefined} data-motion={drawer ? "drawer" : "dialog"} {...(description ? {} : { "aria-describedby": undefined })}
          style={drawer ? { maxWidth: 600 } : undefined} onInput={enter}
          // Escape inside a line that is being edited ends only that edit.
          onEscapeKeyDown={event => { if (document.activeElement?.closest("[data-inline-text]")) event.preventDefault() }}
          onOpenAutoFocus={event => {
            // Start in the first field. Without one, the window itself takes the keyboard.
            const content = event.currentTarget as HTMLElement
            event.preventDefault()
            ;(content.querySelector<HTMLElement>("[data-window-body] :is(input:not([type=hidden], [type=password], [type=checkbox], [type=file]), [data-slot=select-trigger], textarea)") ?? content).focus()
          }}
          className="fixed inset-0 z-50 m-auto flex h-fit max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg flex-col overflow-hidden border border-edge bg-popover text-popover-foreground shadow-xl outline-none">
          <header className="flex shrink-0 items-start gap-4 border-b border-edge py-4 ps-6 pe-4">
            <div className="min-w-0 flex-1">
              <Dialog.Title className="text-base leading-6 font-semibold [overflow-wrap:anywhere]">{title}</Dialog.Title>
              {description && <Dialog.Description className="mt-0.5 text-sm text-muted-foreground">{description}</Dialog.Description>}
            </div>
            <Dialog.Close asChild><Button type="button" variant="ghost" size="icon" aria-label="Close" className="-my-1.5"><X aria-hidden="true" /></Button></Dialog.Close>
          </header>
          <OpenWindow.Provider value={{ saved: done => { typed.current = false; if (done) close() } }}>{children}</OpenWindow.Provider>
          <AskToLeave open={asking} onOpenChange={setAsking} onLeave={close} />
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
/** The same question wherever typed text would be lost. */
export function AskToLeave({ open, onOpenChange, onLeave }: { open: boolean; onOpenChange: (open: boolean) => void; onLeave: () => void }) {
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay data-motion="overlay" className="fixed inset-0 z-[60] bg-black/50" />
        <AlertDialog.Content data-slot="dialog-content" data-motion="dialog" className="fixed inset-0 z-[60] m-auto grid h-fit w-[calc(100%-2rem)] max-w-sm gap-2 border border-edge bg-popover p-6 text-popover-foreground shadow-xl outline-none">
          <AlertDialog.Title className="text-base leading-6 font-semibold">Leave without saving?</AlertDialog.Title>
          <AlertDialog.Description className="text-sm text-muted-foreground">What you entered here is not saved yet.</AlertDialog.Description>
          <div className="mt-4 flex justify-end gap-2">
            <AlertDialog.Cancel asChild><Button type="button" variant="secondary">Keep editing</Button></AlertDialog.Cancel>
            <Button type="button" variant="destructive" onClick={onLeave}>Leave</Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
