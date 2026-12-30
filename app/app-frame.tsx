'use client';
import { startTransition, useEffect, useLayoutEffect, useState, useSyncExternalStore, type MouseEvent, type ReactNode, type SyntheticEvent } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AtSign, BarChart3, BookOpen, Inbox, LifeBuoy, MailWarning, Settings, X } from 'lucide-react';
import { AppShell, type Destination } from '@/components/house/app-shell';
import { PageEnter, PageSkeleton, Shimmer } from '@/components/house/motion';
import { ProductIcon, productName } from '@/components/house/shell';
import { Button } from '@/components/ui/button';
import { notifyComposerLogout, storedComposerBrowser } from '../lib/composer-logout.ts';
import { forgetPages, held } from './held.ts';
import { SettingsFrame } from './settings-frame';
import { settingsMenu } from './settings-menu.ts';
import { roleLabel } from './status';
import { Toast } from './toast';

type FrameUser = { id: string; name: string; email: string; role: string; business: string; slug: string; logo: string | null };

// What one page tells the frame around it: the record's name, and the browser its composer belongs to.
type Info = { label?: string; composerBrowser?: string };
const none: Info = {};
let info = none;
const listeners = new Set<() => void>();
const setInfo = (next: Info) => { info = next; listeners.forEach(listener => listener()); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function PageInfo({ label, composerBrowser }: Info) {
  useLayoutEffect(() => { setInfo({ label, composerBrowser }); return () => setInfo(none); }, [label, composerBrowser]);
  return null;
}

function destinations(user: FrameUser): { caption: string; items: Destination[] }[] {
  const staff = user.role !== 'customer', admin = user.role === 'admin';
  const help = { href: `/help/${user.slug}`, label: 'Help centre', icon: LifeBuoy }, tickets = { href: '/', label: 'Tickets', icon: Inbox };
  return [{ caption: 'Workspace', items: staff ? [tickets, { href: '/notifications', label: 'Mentions', icon: AtSign }, ...(admin ? [{ href: '/intake', label: 'Email triage', icon: MailWarning }] : []),
    help, { href: '/manage/knowledge', label: 'Knowledge base', icon: BookOpen }, { href: '/reports', label: 'Reports', icon: BarChart3 }] : [tickets, help] }];
}
const manage: Destination[] = [{ href: '/settings/profile', label: 'Settings', icon: Settings }];
const inSettings = (path: string) => path.startsWith('/settings');
const inside = (path: string, href: string) => path === href || (href === '/' ? path.startsWith('/tickets/') : href === '/settings/profile' ? inSettings(path) : path.startsWith(href + '/'));

const appPage = (link: HTMLAnchorElement) => {
  const url = new URL(link.href);
  return !link.target && !link.hasAttribute('download') && url.origin === window.location.origin && !/^\/(api|samples|login)(\/|$)/.test(url.pathname) ? url : null;
};
/** Pages come ahead on hover and focus. One that was open before shows at once and is checked again quietly. */
function useHeldPages(path: string) {
  const router = useRouter(), query = new URLSearchParams(useSearchParams());
  query.delete('open');
  const key = path + (query.size ? `?${query}` : '');
  const ahead = (href: string) => {
    held.set(href, Date.now());
    // The whole page, data included. The server checks access for it like for any visit.
    router.prefetch(href, { kind: 'full' } as unknown as Parameters<typeof router.prefetch>[1]);
  };
  useEffect(() => {
    const before = held.get(key);
    held.set(key, Date.now());
    if (!before || Date.now() - before < 4000) return;
    const timer = setTimeout(() => {
      // Never under somebody's hands: a form in use keeps the version it was opened with.
      if (document.activeElement?.matches('input, textarea') || document.querySelector('[role=dialog], form[aria-busy=true]')) return;
      forgetPages(); held.set(key, Date.now());
      startTransition(() => router.refresh());
    }, 350);
    return () => clearTimeout(timer);
  }, [key, router]);
  return (event: SyntheticEvent<HTMLElement>) => {
    const link = (event.target as HTMLElement).closest?.('a[href]'), url = link instanceof HTMLAnchorElement && appPage(link);
    if (!url || url.hash) return;
    const href = url.pathname + url.search;
    if (href !== key && Date.now() - (held.get(href) ?? 0) > 20000) ahead(href);
  };
}

/** The coming page's title, and a shimmer in the shape of what follows. */
function Loading({ title, path, role }: { title?: string; path: string; role: string }) {
  const record = /^\/(tickets|manage\/knowledge)\/./.test(path), bar = (width: string, key: number) => <Shimmer key={key} className={`h-5 rounded-md ${width}`} />;
  // Inside Settings the title and the menu are already right; only the part beside them is still coming.
  if (inSettings(path)) return <PageSkeleton label="Loading page"><SettingsFrame role={role} target={path}><Shimmer className="mb-2 h-6 w-40 rounded-md" /><Shimmer className="mb-5 h-5 w-80 max-w-full rounded-md" /><div data-panel="" className="divide-y divide-edge">{['w-2/5', 'w-3/5', 'w-1/2', 'w-2/3'].map((width, key) => <div key={key} className="px-6 py-5">{bar(width, key)}</div>)}</div></SettingsFrame></PageSkeleton>;
  return <PageSkeleton label="Loading page">
    {title && !record ? <h1 className="mb-7 text-2xl leading-8 font-semibold tracking-tight">{title}</h1> : <Shimmer className="mb-7 h-8 w-72 max-w-full rounded-lg" />}
    {record ? <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]"><div data-panel="" className="grid gap-5 p-6">{['w-1/3', 'w-4/5', 'w-3/5', 'w-1/3', 'w-2/3'].map(bar)}</div><div data-panel="" className="grid content-start gap-5 p-6">{['w-1/2', 'w-3/4', 'w-2/3', 'w-3/5'].map(bar)}</div></div>
      : path === '/reports' ? <div className="grid gap-4"><div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{[0, 1, 2, 3].map(key => <div key={key} data-panel="" className="grid gap-3 p-5">{['w-1/2', 'w-1/3'].map(bar)}</div>)}</div><div className="grid gap-4 lg:grid-cols-2">{[0, 1].map(key => <div key={key} data-panel="" className="grid gap-5 p-6">{['w-2/5', 'w-full', 'w-full', 'w-full'].map(bar)}</div>)}</div></div>
      : <><Shimmer className="mb-4 h-9 w-80 max-w-full rounded-lg" /><div data-panel="" className="divide-y divide-edge">{['w-2/5', 'w-3/5', 'w-1/2', 'w-2/3', 'w-2/5', 'w-1/2'].map((width, key) => <div key={key} className="px-4 py-5">{bar(width, key)}</div>)}</div></>}
  </PageSkeleton>;
}

export function AppFrame({ user, children }: { user: FrameUser | null; children: ReactNode }) {
  const path = usePathname(), page = useSyncExternalStore(subscribe, () => info, () => none);
  // The page somebody asked for. The highlight moves to it at once, and a slow answer shows the skeleton (the wait is in app.css).
  const [target, setTarget] = useState<string | null>(null), [shown, setShown] = useState(path);
  const [error, setError] = useState(''), [signingOut, setSigningOut] = useState(false);
  const near = useHeldPages(path);
  if (shown !== path) { setShown(path); setTarget(null); }

  useEffect(() => {
    // Back or Forward while a page was loading: what is shown now is what they asked for.
    const back = () => setTarget(null);
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);

  const slug = path.startsWith('/help/') ? path.split('/')[2] : undefined;
  if (!user || ['/login', '/setup', '/accept', '/reset', '/recover', '/help'].includes(path) || (slug && slug !== user.slug)) return children;

  const go = (href: string) => { const next = new URL(href, window.location.href).pathname; setTarget(next === path ? null : next); };
  function followed(event: MouseEvent<HTMLElement>) {
    const link = (event.target as HTMLElement).closest?.('a[href]');
    if (!(link instanceof HTMLAnchorElement) || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !appPage(link)) return;
    go(link.href);
  }
  async function signOut() {
    setSigningOut(true); setError('');
    const input = new URLSearchParams({ composer_actor_id: user!.id }), browser = page.composerBrowser ?? storedComposerBrowser();
    if (browser) input.set('composer_browser', browser);
    try {
      const response = await fetch('/api/actions/logout', { method: 'POST', body: input });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Something went wrong. Please try again.');
      if (result.signedOutAt) await notifyComposerLogout({ snapshots: result.composerLogouts, actors: result.legacyActors, signedOutAt: result.signedOutAt });
      window.location.assign(result.redirect);
    } catch (failure) {
      setError(failure instanceof Error && !(failure instanceof TypeError) ? failure.message : `Could not reach ${productName}. Check your connection and try again.`);
      setSigningOut(false);
    }
  }

  const groups = destinations(user), all = [...groups[0].items, ...manage];
  const at = all.find(item => inside(path, item.href)), going = target ? all.find(item => inside(target, item.href)) : undefined;
  // Group / Page / Record. While the next page is on its way, the path already names it.
  const here = target ?? path, shownPage = going ?? at, part = inSettings(here) ? settingsMenu(user.role).flatMap(group => group.items).find(item => item.href === here) : undefined;
  const crumbs = !shownPage ? [{ label: 'Page not found' }] : inSettings(here) ? [{ label: 'Settings', href: '/settings/profile' }, { label: part?.label ?? 'Page not found' }]
    : [{ label: groups[0].caption }, { label: shownPage.label, href: shownPage.href }, ...(shownPage.href === here || going ? [] : [{ label: page.label ?? (path === '/tickets/new' ? 'New ticket' : path.startsWith('/tickets/') ? 'Ticket' : 'Article') }])];
  return <div className="contents" onPointerOver={near} onFocus={near}><AppShell link={Link} brand={{ name: productName, href: '/', mark: <ProductIcon /> }} workspace={{ name: user.business, logo: user.logo }} groups={groups} manage={manage}
    account={{ id: user.id, name: user.name, role: roleLabel(user.role), email: user.email, signOut, signingOut }}
    current={shownPage?.href ?? ''} crumbs={crumbs} onNavigate={(_, href) => go(href)}>
    <div data-page-stack="" data-leaving={Boolean(target)}>
      <div onClick={followed}><PageEnter page={inSettings(path) ? '/settings' : path}>{children}</PageEnter></div>
      {target && <Loading title={going?.label} path={target} role={user.role} />}
    </div>
    {error && <div role="alert" data-content-enter="" className="fixed right-4 bottom-4 z-50 flex max-w-sm items-start gap-2 rounded-xl border border-edge bg-popover p-3 ps-4 shadow-lg"><p className="py-2">{error}</p><Button type="button" variant="ghost" size="icon" aria-label="Dismiss" onClick={() => setError('')}><X aria-hidden="true" /></Button></div>}
    <Toast />
  </AppShell></div>;
}
