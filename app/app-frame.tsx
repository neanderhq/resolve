'use client';
import { useEffect, useLayoutEffect, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Activity, AtSign, BarChart3, BookOpen, Inbox, LifeBuoy, MailWarning, ShieldCheck, Timer, Users, X } from 'lucide-react';
import { AppShell, type Destination } from '@/components/house/app-shell';
import { PageEnter, PageSkeleton, Shimmer } from '@/components/house/motion';
import { ProductIcon, productName } from '@/components/house/shell';
import { Button } from '@/components/ui/button';
import { notifyComposerLogout, storedComposerBrowser } from '../lib/composer-logout.ts';
import { roleLabel } from './status';

type FrameUser = { id: string; name: string; email: string; role: string; business: string; slug: string };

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

function destinations(user: FrameUser): { groups: { caption: string; items: Destination[] }[]; manage: Destination[] } {
  const staff = user.role !== 'customer', admin = user.role === 'admin';
  const help = { href: `/help/${user.slug}`, label: 'Help centre', icon: LifeBuoy }, tickets = { href: '/', label: 'Tickets', icon: Inbox };
  return {
    groups: [{ caption: 'Workspace', items: staff ? [tickets, { href: '/notifications', label: 'Mentions', icon: AtSign }, help, { href: '/manage/knowledge', label: 'Knowledge base', icon: BookOpen }, { href: '/reports', label: 'Reports', icon: BarChart3 }] : [tickets, help] }],
    manage: staff ? [{ href: '/manage', label: 'People & teams', icon: Users }, ...(admin ? [
      { href: '/manage/sla', label: 'SLA policies', icon: Timer }, { href: '/manage/service-check', label: 'Service check', icon: Activity },
      { href: '/intake', label: 'Email triage', icon: MailWarning }, { href: '/manage/operations', label: 'Operations & audit', icon: ShieldCheck },
    ] : [])] : [],
  };
}
const inside = (path: string, href: string) => path === href || (href === '/' ? path.startsWith('/tickets/') : href !== '/manage' && path.startsWith(href + '/'));

function Loading() {
  return <PageSkeleton label="Loading page">
    <Shimmer className="mb-7 h-8 w-56 rounded-lg" />
    <div data-panel="" className="grid gap-5 p-6">{['w-2/5', 'w-3/5', 'w-1/2', 'w-2/3', 'w-2/5', 'w-1/2'].map((width, index) => <Shimmer key={index} className={`h-5 rounded-md ${width}`} />)}</div>
  </PageSkeleton>;
}

export function AppFrame({ user, children }: { user: FrameUser | null; children: ReactNode }) {
  const path = usePathname(), page = useSyncExternalStore(subscribe, () => info, () => none);
  // The page somebody asked for. The highlight moves to it at once, and a slow answer shows the skeleton (the wait is in app.css).
  const [target, setTarget] = useState<string | null>(null), [shown, setShown] = useState(path);
  const [error, setError] = useState(''), [signingOut, setSigningOut] = useState(false);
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
    if (!(link instanceof HTMLAnchorElement) || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.target || link.hasAttribute('download')) return;
    const url = new URL(link.href);
    if (url.origin === window.location.origin && !/^\/(api|samples)\//.test(url.pathname)) go(link.href);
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

  const { groups, manage } = destinations(user), all = [...groups.flatMap(group => group.items), ...manage];
  const at = all.find(item => inside(path, item.href)), going = target && all.find(item => inside(target, item.href));
  const crumbs = !at ? [{ label: 'Page not found' }] : at.href === path ? [{ label: at.label }]
    : [{ label: at.label, href: at.href }, { label: page.label ?? (path === '/tickets/new' ? 'New ticket' : path.startsWith('/tickets/') ? 'Ticket' : 'Article') }];
  return <AppShell link={Link} brand={{ name: productName, href: '/', mark: <ProductIcon /> }} workspace={{ name: user.business }} groups={groups} manage={manage}
    account={{ id: user.id, name: user.name, role: roleLabel(user.role), email: user.email, signOut, signingOut }}
    current={(going || at)?.href ?? ''} crumbs={crumbs} onNavigate={(_, href) => go(href)}>
    <div data-page-stack="" data-leaving={Boolean(target)}>
      <div onClick={followed}><PageEnter page={path}>{children}</PageEnter></div>
      {target && <Loading />}
    </div>
    {error && <div role="alert" data-content-enter="" className="fixed right-4 bottom-4 z-50 flex max-w-sm items-start gap-2 rounded-xl border border-edge bg-popover p-3 ps-4 shadow-lg"><p className="py-2">{error}</p><Button type="button" variant="ghost" size="icon" aria-label="Dismiss" onClick={() => setError('')}><X aria-hidden="true" /></Button></div>}
  </AppShell>;
}
