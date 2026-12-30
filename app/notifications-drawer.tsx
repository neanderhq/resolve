'use client';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Dialog } from 'radix-ui';
import { Bell, X } from 'lucide-react';
import { InitialsAvatar } from '@/components/house/initials-avatar';
import { productName } from '@/components/house/shell';
import { Button } from '@/components/ui/button';
import type { useAddressedWindow } from '@/components/ui/dialog';
import { Empty } from '@/components/ui/display';
import { DateLabel } from './date-label';
import { forgetPages } from './held.ts';
import { ProductLoader } from './product-loader';

type Item = { id: string; ticket_id: string; message_id: string; subject: string; actor: string; read_at: string | null; created_at: string };
const unreachable = `Could not reach ${productName}. Check your connection and try again.`;
async function ask<T>(address: string, input?: Record<string, string>): Promise<T> {
  const response = await fetch(address, input ? { method: 'POST', body: new URLSearchParams(input), keepalive: true } : { cache: 'no-store' }).catch(() => { throw new Error(unreachable); });
  const reply = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(reply.error || 'Something went wrong. Please try again.');
  return reply;
}

// With the side panel on screen they stand beside it and the page stays usable. Without it they fill the screen.
const wideEnough = '(min-width: 901px)';
const watchWidth = (listener: () => void) => { const query = window.matchMedia(wideEnough); query.addEventListener('change', listener); return () => query.removeEventListener('change', listener); };

/** Notifications over the page somebody is on. `onUnread` keeps the number in the side panel right, `onGo` tells the frame which page comes next.
 *  `open` can come before its address, while the page behind it is still coming. */
export function NotificationsDrawer({ panel, open, onEarlyEnd, onUnread, onGo }: { panel: ReturnType<typeof useAddressedWindow>; open: boolean; onEarlyEnd: () => void; onUnread: (count: number) => void; onGo: (href: string) => void }) {
  const router = useRouter(), beside = useSyncExternalStore(watchWidth, () => window.matchMedia(wideEnough).matches, () => false);
  const [items, setItems] = useState<Item[]>(), [error, setError] = useState(''), [onlyUnread, setOnlyUnread] = useState(false), [marking, setMarking] = useState(false);
  const leaving = useRef(false);
  const show = useCallback((next: Item[]) => { setItems(next); onUnread(next.filter(item => !item.read_at).length); }, [onUnread]);
  const load = useCallback(() => ask<{ notifications: Item[] }>('/api/notifications').then(({ notifications }) => { setError(''); show(notifications); }, (failure: Error) => setError(failure.message)), [show]);
  useEffect(() => { if (open) { leaving.current = false; void load(); } }, [open, load]);

  const unread = items?.filter(item => !item.read_at) ?? [], shown = onlyUnread ? unread : items;
  function follow(event: MouseEvent, item: Item) {
    if (!item.read_at) {
      show(items!.map(other => other === item ? { ...item, read_at: new Date().toISOString() } : other));
      // The ticket opens either way. If this fails, the next look shows it as unread again.
      void ask('/api/actions/read-notification', { id: item.id }).catch(() => undefined);
    }
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    leaving.current = true;
    const href = `/tickets/${item.ticket_id}#message-${item.message_id}`;
    onEarlyEnd(); onGo(href); forgetPages();
    // The ticket takes the drawer's place in the history, so Back returns to the page before.
    if (panel.replaceable()) router.replace(href); else router.push(href);
  }
  async function readAll() {
    setMarking(true); setError('');
    const at = new Date().toISOString();
    try { await ask('/api/actions/read-all-notifications', { newest: items![0].id }); show(items!.map(item => ({ ...item, read_at: item.read_at ?? at }))); }
    catch (failure) { setError((failure as Error).message); }
    setMarking(false);
  }

  // In the shell, so it moves along with the side panel.
  const place = beside ? document.querySelector<HTMLElement>('[data-app-shell]') : undefined;
  return <Dialog.Root modal={!beside} open={open} onOpenChange={next => { if (!next) { onEarlyEnd(); panel.close(); } }}>
    <Dialog.Portal container={place}>
      {!beside && <Dialog.Overlay data-motion="overlay" className="fixed inset-0 z-50 bg-black/50" />}
      <Dialog.Content {...(beside ? { 'data-side-window': '' } : { 'data-slot': 'dialog-content', 'data-drawer': '', 'data-motion': 'drawer' })} aria-describedby={undefined} className={`bg-popover text-popover-foreground outline-none ${beside ? '' : 'fixed inset-0! z-50 w-screen! max-w-none! rounded-none! border-0! shadow-xl'}`}
        // Tab goes on to the page instead of round in here.
        onKeyDownCapture={event => { if (beside && event.key === 'Tab') event.stopPropagation(); }}
        onEscapeKeyDown={event => { if (document.activeElement?.closest('[data-inline-text]')) event.preventDefault(); }}
        onFocusOutside={event => { if (beside) event.preventDefault(); }}
        // The frame closes it: a click on the page also does what it was meant for.
        onPointerDownOutside={event => { if (beside) event.preventDefault(); }}
        onOpenAutoFocus={event => { event.preventDefault(); (event.currentTarget as HTMLElement).focus(); }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          // Whatever they pressed or moved on to keeps the keyboard.
          if (leaving.current || (beside && document.activeElement !== document.body)) return;
          // On a phone the side panel is closed again, so its button stands in.
          [...document.querySelectorAll<HTMLElement>('[data-app-sidebar] a[href="/notifications"], [data-ui="menu-button"]')].find(place => place.checkVisibility())?.focus();
        }}>
        <header className="flex shrink-0 items-center gap-2 border-b border-edge py-4 ps-6 pe-4">
          <Dialog.Title className="min-w-0 flex-1 text-base leading-6 font-semibold">Notifications</Dialog.Title>
          {unread.length > 0 && <Button type="button" variant="ghost" size="sm" className="-my-1.5" aria-busy={marking} disabled={marking} onClick={() => void readAll()}>Mark all as read</Button>}
          <Dialog.Close asChild><Button type="button" variant="ghost" size="icon" aria-label="Close" className="-my-1.5"><X aria-hidden="true" /></Button></Dialog.Close>
        </header>
        {items && items.length > 0 && <div role="group" aria-label="Show" className="flex shrink-0 gap-1 border-b border-edge px-5 py-2">
          {[false, true].map(only => <button key={String(only)} type="button" aria-pressed={onlyUnread === only} onClick={() => setOnlyUnread(only)}
            className="inline-flex h-8 items-center rounded-md px-3 text-sm font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-muted aria-pressed:text-foreground max-md:h-11">{only ? 'Unread' : 'All'}</button>)}
        </div>}
        {error && items && <p role="alert" className="shrink-0 border-b border-edge px-6 py-3 text-sm text-destructive">{error}</p>}
        <div data-window-body="" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {shown?.length ? <ul className="divide-y divide-edge">{shown.map(item => <li key={item.id}>
            <a href={`/tickets/${item.ticket_id}#message-${item.message_id}`} onClick={event => follow(event, item)} className="flex items-start gap-3 px-6 py-3.5 text-sm outline-none transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
              <InitialsAvatar name={item.actor} size="small" />
              <span className="grid min-w-0 flex-1 gap-0.5"><span className="line-clamp-2 [overflow-wrap:anywhere]"><span className="font-medium">{item.actor}</span> mentioned you in <span className="font-medium">{item.subject}</span></span>
                <span className="text-xs text-muted-foreground"><DateLabel date={item.created_at} time /></span></span>
              {!item.read_at && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary"><span className="sr-only">Unread</span></span>}
            </a></li>)}</ul>
            : items ? <div className="grid min-h-full place-items-center"><Empty icon={Bell} title="You’re all caught up">{onlyUnread && items.length ? 'Everything here is read.' : 'When a colleague mentions you in a private note, it appears here.'}</Empty></div>
            : <div className="grid min-h-full place-items-center p-6">{error ? <div role="alert" className="grid justify-items-center gap-3 text-center text-sm"><p>{error}</p><Button type="button" variant="secondary" onClick={() => { setError(''); void load(); }}>Try again</Button></div>
              : <div data-drawer-loader=""><ProductLoader label="Loading notifications" size="small" /></div>}</div>}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
