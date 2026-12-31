import Link from 'next/link';
import type { ReactNode } from 'react';
import { ProductIcon, productName } from '@/components/house/shell';
import { Button } from '@/components/ui/button';
import { logoAddress } from '../../lib/company.ts';
import type { Actor } from '../../lib/auth.ts';

/** The help centre for visitors. Someone signed in to this workspace has the app's own frame around it. */
export function HelpFrame({ user, business, children }: { user?: Actor; business: { name: string; slug: string; logo: string | null }; children: ReactNode }) {
  if (user) return children;
  return <div className="flex min-h-dvh flex-col">
    <header className="border-b border-edge bg-card"><div className="mx-auto flex h-14 w-full max-w-4xl items-center gap-3 px-6 max-sm:px-4">
      <Link href={`/help/${business.slug}`} className="flex min-w-0 flex-1 items-center gap-2 font-semibold">{business.logo ? <img src={logoAddress(business.logo)!} alt="" className="size-7 shrink-0 rounded-lg object-contain" /> : <span aria-hidden="true" className="grid size-7 shrink-0 place-items-center rounded-lg bg-foreground text-[13px] text-background">{business.name.trim()[0]?.toUpperCase()}</span>}<span className="truncate">{business.name} help</span></Link>
      <Button variant="secondary" asChild><Link href="/login">Sign in</Link></Button></div></header>
    <main className="mx-auto w-full max-w-4xl flex-1 px-6 py-8 max-sm:px-4">{children}</main>
    <footer className="mx-auto flex w-full max-w-4xl items-center gap-2 px-6 py-6 text-xs text-muted-foreground max-sm:px-4"><span data-brand-mark="" aria-hidden="true" className="grid size-5 place-items-center rounded-full bg-[var(--product-mark)] text-white [&>svg]:size-3"><ProductIcon /></span>{productName}</footer>
  </div>;
}
