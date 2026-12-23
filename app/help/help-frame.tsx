import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Actor } from '../../lib/auth.ts';
import { Brand, Shell } from '../ui';

export function HelpFrame({ user, business, children }: { user?: Actor; business: { name: string; slug: string }; children: ReactNode }) {
  if (user) return <Shell user={user} active="help">{children}</Shell>;
  return <div className="public-help"><header className="panel"><Brand /><nav aria-label="Help navigation"><Link href={`/help/${business.slug}`}>{business.name} help</Link><Link href="/login">Sign in</Link></nav></header><main>{children}</main><footer>Neander Customer Help Desk · Clear answers, a little more human.</footer></div>;
}
