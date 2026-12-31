'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AskToLeave } from '@/components/ui/dialog';

/** Inside a form on a page of its own: once something is typed, a link asks before it leaves. Saving puts a fresh one here. */
export function LeaveGuard() {
  const router = useRouter(), place = useRef<HTMLSpanElement>(null), typed = useRef(false), [next, setNext] = useState<HTMLAnchorElement>();
  useEffect(() => {
    const form = place.current?.closest('form'), enter = () => { typed.current = true; };
    const follow = (event: MouseEvent) => {
      if (!typed.current || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a[href]');
      if (!link || link.target || link.hasAttribute('download') || link.origin !== window.location.origin
        // Notifications open over this page, so nothing is left.
        || link.pathname === '/notifications') return;
      event.preventDefault(); event.stopImmediatePropagation(); setNext(link);
    };
    const unload = (event: BeforeUnloadEvent) => { if (typed.current) event.preventDefault(); };
    form?.addEventListener('input', enter); window.addEventListener('click', follow, true); window.addEventListener('beforeunload', unload);
    return () => { form?.removeEventListener('input', enter); window.removeEventListener('click', follow, true); window.removeEventListener('beforeunload', unload); };
  }, []);
  return <span ref={place} hidden><AskToLeave open={next !== undefined} onOpenChange={open => { if (!open) setNext(undefined); }} onLeave={() => { typed.current = false; const link = next!; setNext(undefined);
    // The same press again, with everything it does. A link that is gone by now still leads to its page.
    if (link.isConnected) link.click(); else router.push(link.pathname + link.search + link.hash); }} /></span>;
}
