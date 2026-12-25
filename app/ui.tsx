import { LogoutItem } from "@/components/family-account";
import { Sidebar, Drawer } from "@/components/family-sidebar";
import { Account } from "@/components/family-account";
import { MessagesSquare as ProductIcon } from "lucide-react";
import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect, notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { BarChart3, BookOpen, Inbox, LifeBuoy, ShieldCheck, Users } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { firstSetupAvailable, type Actor } from '../lib/auth.ts';
import { AppError, SESSION_COOKIE } from '../lib/security.ts';
import { ActionForm } from './forms';

export const sessionToken = async () => (await cookies()).get(SESSION_COOKIE)?.value;
export function handlePageError(error: unknown): never {
  if (error instanceof AppError && error.status === 401) redirect('/login?session=ended');
  if (error instanceof AppError && [400, 403, 404].includes(error.status)) notFound();
  throw error;
}
export function Brand({ className = "" }: { className?: string }) { return <span className={`brand ${className}`.trim()}><span data-ui="brand-mark" data-auth={className.includes("auth-brand") ? "" : undefined} aria-hidden="true"><ProductIcon /></span><span data-ui="brand-name">Neander Customer Help Desk</span></span>; }
export function Shell({ user, children, active = 'tickets', composerBrowser }: { user: Actor; children: ReactNode; active?: string; composerBrowser?: string }) {
  const brand = <Brand />;
  const destinations = <nav aria-label="Main navigation"><Link aria-current={active === 'tickets' ? "page" : undefined} className={active === 'tickets' ? 'selected' : ''} href="/" title={user.role === 'customer' ? 'Your tickets' : 'Ticket inbox'}><Inbox className="size-4" aria-hidden="true" /><span>{user.role === 'customer' ? 'Your tickets' : 'Ticket inbox'}</span></Link><Link aria-current={active === 'help' ? "page" : undefined} className={active === 'help' ? 'selected' : ''} href={`/help/${user.slug}`} title="Help centre"><LifeBuoy className="size-4" aria-hidden="true" /><span>Help centre</span></Link>{user.role !== 'customer' && <><Link aria-current={active === 'knowledge' ? "page" : undefined} className={active === 'knowledge' ? 'selected' : ''} href="/manage/knowledge" title="Knowledge base"><BookOpen className="size-4" aria-hidden="true" /><span>Knowledge base</span></Link><Link aria-current={active === 'reports' ? "page" : undefined} className={active === 'reports' ? 'selected' : ''} href="/reports" title="Reports"><BarChart3 className="size-4" aria-hidden="true" /><span>Reports</span></Link><Link aria-current={active === 'manage' ? "page" : undefined} className={active === 'manage' ? 'selected' : ''} href="/manage" title="People & teams"><Users className="size-4" aria-hidden="true" /><span>People & teams</span></Link>{user.role === 'admin' && <Link href="/manage/operations" title="Operations & audit"><ShieldCheck className="size-4" aria-hidden="true" /><span>Operations &amp; audit</span></Link>}</>}</nav>;
  return <div className="app-shell"><Sidebar brand={brand}>{destinations}</Sidebar><div className="main-area"><header data-ui="shell-header">
      <Drawer brand={brand}>{destinations}</Drawer>
      <nav aria-label="Breadcrumb"><Link href="/">Workspace</Link> / <span aria-current="page">{active === 'manage' ? 'People & teams' : active === 'help' ? 'Help centre' : active === 'knowledge' ? 'Knowledge base' : active === 'reports' ? 'Reports' : 'Tickets'}</span></nav>
      <Account name={user.name} email={user.email} detail={[user.business_name, user.role]}>
        <ActionForm operation="logout"><input type="hidden" name="composer_actor_id" value={user.id} />{composerBrowser && <input type="hidden" name="composer_browser" value={composerBrowser} />}<LogoutItem /></ActionForm>
      </Account>
    </header><main className="content">{children}</main><footer>Made for moving things forward. <strong>Neander Customer Help Desk</strong></footer></div></div>;
}
export async function SignIn({ reset = false, ended = false }: { reset?: boolean; ended?: boolean }) {
  const setupAvailable = await firstSetupAvailable().catch(() => false);
  return <AuthFrame title="Welcome back" description="Sign in to pick up where you left off." headingId="sign-in" secondary={setupAvailable ? <Link className="secondary" href="/setup">Set up Neander Customer Help Desk</Link> : <p className="auth-help">New here? Ask your workspace administrator for access.</p>}>
    {!process.env.DATABASE_URL && <p className="notice">Workspace setup is needed. Your administrator must connect the database, apply migrations and create the first administrator. No demo accounts are enabled.</p>}
    {reset && <p className="notice success">Password updated. Sign in with your new password.</p>}
    {ended && <p className="notice">Your session ended. Please sign in again.</p>}
    <ActionForm operation="login">
      <label>Business workspace<input name="workspace" autoComplete="organization" placeholder="e.g. acme-support" maxLength={63} required /></label>
      <label>Email address<input name="email" type="email" autoComplete="username" placeholder="you@company.com" maxLength={254} required /></label>
      <div className="auth-field"><div className="auth-label-row"><label htmlFor="login-password">Password</label><Link href="/recover">Forgot password?</Link></div><input id="login-password" name="password" type="password" autoComplete="current-password" maxLength={128} required /></div>
      <button className="primary">Sign in</button>
    </ActionForm>
  </AuthFrame>;
}
export function AuthFrame({ title, description, children, focusSignIn = false, headingId, secondary }: { title: string; description: string; children?: ReactNode; focusSignIn?: boolean; headingId?: string; secondary?: ReactNode }) {
  const back = focusSignIn ? <a className="auth-ghost" href="/login#sign-in">← Back to sign in</a> : <Link className="auth-ghost" href="/login">← Back to sign in</Link>;
  return <main className="auth-page foundation-account">
    <Brand className="auth-brand" />
    <Card className="auth-card gap-0 shadow-none">
      <h1 id={headingId} tabIndex={headingId ? -1 : undefined}>{title}</h1>
      <p className="auth-description">{description}</p>
      {children}
      <div className="auth-secondary">{secondary ?? back}</div>
    </Card>
    <p className="auth-footer">Thoughtful support. A little more human.</p>
  </main>;
}
export function Status({ status }: { status: string }) { return <span className={`status ${status}`}><span />{{ new: 'New', open: 'Open', pending_customer: 'Pending customer', resolved: 'Resolved', closed: 'Closed' }[status] || status}</span>; }
export function DateLabel({ date }: { date: Date }) { return <time dateTime={date.toISOString()}>{date.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })} UTC</time>; }
