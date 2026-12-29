import type { ReactNode } from "react"

/** One part of Settings: its name, one line about it, its main button, and what it holds. */
export function SettingsSection({ title, description, action, children }: { title: string; description?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby="settings-section" className="min-w-0">
      <div className="mb-4 flex items-start justify-between gap-x-6 gap-y-3 max-sm:flex-wrap">
        <div className="min-w-0"><h2 id="settings-section" className="text-lg leading-6 font-semibold">{title}</h2>{description && <p className="mt-1 max-w-3xl text-muted-foreground">{description}</p>}</div>
        {action && <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div>}
      </div>
      {children}
    </section>
  )
}
/** Settings below each other in one panel. */
export function SettingRows({ children }: { children: ReactNode }) {
  return <div data-panel="" className="divide-y divide-edge">{children}</div>
}
/** The name and its help on the left, the value or the control at the right edge. */
export function SettingRow({ label, help, children }: { label: string; help?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-16 items-center justify-between gap-x-8 gap-y-2 px-6 py-4 max-sm:flex-col max-sm:items-stretch max-sm:px-4">
      <div className="min-w-0"><p className="font-medium">{label}</p>{help && <p className="max-w-3xl text-muted-foreground">{help}</p>}</div>
      <div className="min-w-0 shrink-0 sm:max-w-[50%]">{children}</div>
    </div>
  )
}
