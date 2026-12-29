'use client';
import { useEffect, useRef, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { forgetPages } from './held.ts';

/** After a save: brings in the new data, or the next page, without loading the app again. `then` runs once it is on screen, and `leave`
 * also when the part that saved is gone by then: another page is open, or the form made way for a new one. */
export function useSettle() {
  const router = useRouter(), [settling, start] = useTransition(), after = useRef<(() => void) | null>(null), left = useRef<(() => void) | null>(null);
  useEffect(() => { if (!settling && after.current) { const then = after.current; after.current = null; then(); left.current?.(); left.current = null; } }, [settling]);
  useEffect(() => () => { left.current?.(); left.current = null; }, []);
  function settle(href: string, then: () => void, follow = false, leave?: () => void) {
    const next = new URL(href, window.location.href), stays = next.pathname === window.location.pathname && !follow && (!next.search || next.search === window.location.search);
    after.current = then; left.current = leave ?? null;
    forgetPages();
    start(() => { if (!stays) router.push(href); router.refresh(); });
  }
  return [settling, settle] as const;
}
