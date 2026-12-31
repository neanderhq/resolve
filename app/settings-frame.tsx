'use client';
import { useEffect, useRef, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Archive, Building, Building2, CircleUserRound, History, ListChecks, MessageSquareText, SunMoon, Timer, UserMinus, Users, UsersRound, type LucideIcon } from 'lucide-react';
import { SlideMark } from '@/components/house/motion';
import { settingsMenu } from './settings-menu.ts';

const icons: Record<string, LucideIcon> = { profile: CircleUserRound, appearance: SunMoon, company: Building2, people: Users, organizations: Building, groups: UsersRound, replies: MessageSquareText, sla: Timer, 'service-check': ListChecks, departing: UserMinus, archive: Archive, activity: History };

/** The Settings title and menu. It stays in place while the parts beside it change. */
export function SettingsFrame({ role, target, children }: { role: string; target?: string; children: ReactNode }) {
  const path = usePathname(), current = target ?? path, menu = useRef<HTMLElement>(null);
  // Up to 1100 px the menu is one line that scrolls: bring the open part into view.
  useEffect(() => {
    const nav = menu.current, track = nav?.firstElementChild;
    if (!nav || !track) return;
    // The words get their final width only once the font is here, so it follows the width.
    const sizes = new ResizeObserver(() => {
      const on = nav.querySelector<HTMLElement>('[aria-current=page]');
      if (on && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2;
    });
    sizes.observe(nav); for (const group of track.children) sizes.observe(group);
    return () => sizes.disconnect();
  }, [current]);
  return <>
    <div data-page-heading=""><div><h1>Settings</h1><p>{role === 'customer' ? 'Your account and how the app looks.' : 'Your account, and how this workspace runs.'}</p></div></div>
    <div className="flex flex-col gap-6 min-[1101px]:flex-row min-[1101px]:gap-8">
      {/* Beside the side panel there is room for this menu from 1101 px. Below that it is one line above the page.
          200 px for the entries, and 3 px on each side for the focus ring. */}
      <nav ref={menu} aria-label="Settings" data-stick="" data-settings-menu="" className="shrink-0 min-[1101px]:w-[206px]">
        <div data-slide-track="" className="relative flex gap-1 max-[1100px]:w-max max-[1100px]:px-6 max-md:px-4 min-[1101px]:flex-col min-[1101px]:gap-0.5">
          <SlideMark className="rounded-lg bg-[var(--nav-active)]" />
          {settingsMenu(role).map((group, index) => <div key={group.caption} role="group" aria-label={group.caption} className={`flex gap-1 min-[1101px]:flex-col min-[1101px]:gap-0.5 ${index ? 'min-[1101px]:mt-4' : ''}`}>
            <p aria-hidden="true" className="px-3 pb-1 text-xs font-medium text-muted-foreground max-[1100px]:hidden">{group.caption}</p>
            {group.items.map(item => {
              const Icon = icons[item.href.split('/')[2]];
              return <Link key={item.href} href={item.href} scroll={false} aria-current={current === item.href ? 'page' : undefined}
                className="relative flex min-h-9 items-center gap-2.5 rounded-lg px-3 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground aria-[current=page]:text-foreground max-md:min-h-11 min-[1101px]:not-aria-[current=page]:hover:bg-accent"><Icon aria-hidden="true" className="size-4 shrink-0" />{item.label}</Link>;
            })}
          </div>)}
        </div>
      </nav>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  </>;
}
