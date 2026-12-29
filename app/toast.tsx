'use client';
import { useEffect, useSyncExternalStore } from 'react';
import { Check } from 'lucide-react';

type Said = { text: string; id: number } | null;
let said: Said = null;
const listeners = new Set<() => void>();
const set = (next: Said) => { said = next; listeners.forEach(listener => listener()); };
/** A short confirmation at the bottom of the window. */
export const say = (text: string) => set({ text, id: (said?.id ?? 0) + 1 });

export function Toast() {
  const now = useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => said, () => null);
  useEffect(() => { if (!now) return; const timer = setTimeout(() => set(null), 3000); return () => clearTimeout(timer); }, [now]);
  return <div role="status" className="pointer-events-none fixed inset-x-0 bottom-6 z-[70] flex justify-center px-4">
    {now && <p key={now.id} data-toast="" data-content-enter="" className="flex items-center gap-2 rounded-lg border border-edge bg-popover px-3.5 py-2 text-sm font-medium text-popover-foreground shadow-lg"><Check aria-hidden="true" className="size-4 text-muted-foreground" />{now.text}</p>}
  </div>;
}
