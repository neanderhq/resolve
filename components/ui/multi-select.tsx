"use client"

import { DropdownMenu } from "radix-ui"
import { Check, ChevronDown } from "lucide-react"
import { cn } from "../../lib/utils"
import { menuPanel, menuRow } from "./row-menu"

/** Several choices from one list. It stays open while they are ticked, and says what is chosen when closed. */
export function MultiSelect({ label, any, noun, options, value, onChange, className }: {
  label: string; any: string; noun: string; options: { value: string; label: string }[]; value: string[]; onChange: (value: string[]) => void; className?: string
}) {
  const chosen = options.filter(option => value.includes(option.value))
  const text = !chosen.length ? any : chosen.length === 1 ? chosen[0].label : `${chosen.length} ${noun}`
  const row = cn(menuRow, "data-[highlighted]:bg-accent")
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger data-slot="select-trigger" data-value={value.join(",")} aria-label={`${label}: ${text}`}
        className={cn("flex h-9 min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-input bg-card px-3 text-start text-sm font-normal text-foreground outline-none transition-[border-color,box-shadow] duration-150 max-md:h-11 max-md:text-base", className)}>
        <span className="min-w-0 flex-1 truncate">{text}</span><ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content data-motion="popup" align="start" sideOffset={6} collisionPadding={12} className={cn(menuPanel, "min-w-(--radix-dropdown-menu-trigger-width)")}>
          {options.map(option => (
            <DropdownMenu.CheckboxItem key={option.value} data-value={option.value} checked={value.includes(option.value)} onSelect={event => event.preventDefault()} className={row}
              onCheckedChange={on => onChange(options.map(item => item.value).filter(item => item === option.value ? on : value.includes(item)))}>
              <span aria-hidden="true" className={cn("grid size-4 shrink-0 place-items-center rounded border border-input", value.includes(option.value) && "border-primary bg-primary text-primary-foreground")}><DropdownMenu.ItemIndicator><Check className="size-3" /></DropdownMenu.ItemIndicator></span>
              <span className="min-w-0 flex-1">{option.label}</span>
            </DropdownMenu.CheckboxItem>
          ))}
          {chosen.length > 0 && <><DropdownMenu.Separator className="-mx-1.5 my-1.5 h-px bg-edge" /><DropdownMenu.Item onSelect={event => { event.preventDefault(); onChange([]) }} className={cn(row, "text-muted-foreground")}>Clear</DropdownMenu.Item></>}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
