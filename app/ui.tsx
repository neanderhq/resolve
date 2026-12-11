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
export function Brand() { return <Link href="/" className="brand"><span className="brand-mark" aria-hidden="true">r<span>↗</span></span>resolve<span className="brand-dot" aria-hidden="true">.</span></Link>; }
export function Shell({ user, children, active = 'tickets' }: { user: Actor; children: ReactNode; active?: string }) {
  return <div className="app-shell"><aside className="sidebar" aria-label="Workspace sidebar"><Brand /><div className="workspace"><span className="workspace-icon">{user.business_name.slice(0, 1)}</span><div><strong>{user.business_name}</strong><small>Your support workspace</small></div><span className="live-dot" /></div><p className="nav-label">Workspace</p><nav aria-label="Main navigation"><Link className={active === 'tickets' ? 'selected' : ''} href="/"><Inbox className="size-4" aria-hidden="true" />{user.role === 'customer' ? 'Your tickets' : 'Ticket inbox'}</Link><Link className={active === 'help' ? 'selected' : ''} href={`/help/${user.slug}`}><LifeBuoy className="size-4" aria-hidden="true" />Help centre</Link>{user.role !== 'customer' && <><Link className={active === 'knowledge' ? 'selected' : ''} href="/manage/knowledge"><BookOpen className="size-4" aria-hidden="true" />Knowledge base</Link><Link className={active === 'reports' ? 'selected' : ''} href="/reports"><BarChart3 className="size-4" aria-hidden="true" />Reports</Link><Link className={active === 'manage' ? 'selected' : ''} href="/manage"><Users className="size-4" aria-hidden="true" />People & teams</Link>{user.role === 'admin' && <Link href="/manage/operations"><ShieldCheck className="size-4" aria-hidden="true" />Operations &amp; audit</Link>}</>}</nav><div className="sidebar-bottom"><div className="support-tip"><span>✳</span><strong>A little clarity goes a long way.</strong><p>One conversation. One place. A better way forward.</p></div><div className="profile"><span className="avatar">{user.name.slice(0, 1)}</span><div><strong>{user.name}</strong><small>{user.role === 'admin' ? 'Administrator' : user.role === 'manager' ? 'Support manager' : user.role === 'agent' ? 'Support agent' : 'Customer'}</small></div></div><ActionForm operation="logout"><button className="text-button">Sign out</button></ActionForm></div></aside><div className="main-area"><header className="topbar"><span>Workspace <span className="slash">/</span> {active === 'manage' ? 'People & teams' : active === 'help' ? 'Help centre' : active === 'knowledge' ? 'Knowledge base' : active === 'reports' ? 'Reports' : 'Tickets'}</span><span className="topbar-right"><span className="live-dot" /> All in one place</span></header><main className="content">{children}</main><footer>Made for moving things forward. <strong>Resolve</strong></footer></div></div>;
}
export async function SignIn({ reset = false, ended = false }: { reset?: boolean; ended?: boolean }) {
  const setupAvailable = await firstSetupAvailable().catch(() => false);
  return <main className="auth-layout"><section className="auth-story"><Brand /><div><p className="eyebrow">Less back-and-forth. More forward.</p><h1>A clearer path<br />to resolution<span>.</span></h1><p className="auth-description">Good support starts with a conversation.<br />Bring your people, requests, and next steps together.</p><div className="story-card"><div className="story-avatar">✓</div><div><strong>From “Can you help?” to “All sorted.”</strong><p>Give every request a place to move forward.</p></div><span>↗</span></div></div><p className="auth-footnote">Thoughtful support. A little more human.</p></section><section className="auth-panel"><div className="auth-card"><span className="pill">Your workspace, connected</span><h2 id="sign-in" tabIndex={-1}>Welcome back.</h2><p className="muted">Sign in to pick up where you left off.</p>{!process.env.DATABASE_URL && <p className="notice">Workspace setup is needed. Your administrator must connect the database, apply migrations and create the first administrator. No demo accounts are enabled.</p>}{reset && <p className="notice success">Password updated. Sign in with your new password.</p>}{ended && <p className="notice">Your session ended. Please sign in again.</p>}<ActionForm operation="login"><label>Business workspace<input name="workspace" autoComplete="organization" placeholder="e.g. acme-support" maxLength={63} required /></label><label>Email address<input name="email" type="email" autoComplete="username" placeholder="you@company.com" maxLength={254} required /></label><label>Password<input name="password" type="password" autoComplete="current-password" maxLength={128} required /></label><div className="form-aside"><Link href="/recover">Forgot password?</Link></div><button className="primary">Sign in to Resolve</button></ActionForm><p className="auth-help">{setupAvailable ? <Link href="/setup">Set up Resolve</Link> : "New here? Ask your workspace administrator for access."}</p></div><p className="secure-note">Secure, private, and focused on your work.</p></section></main>;
}
export function AuthFrame({ title, description, children, focusSignIn = false }: { title: string; description: string; children?: ReactNode; focusSignIn?: boolean }) {
  return <main className="simple-auth foundation-account">
    <Brand />
    <Card className="panel gap-0 shadow-none">
      <p className="eyebrow">Resolve account</p>
      <h1>{title}</h1>
      <p className="muted">{description}</p>
      {children}
      {focusSignIn ? <a className="back-link self-start" href="/login#sign-in">← Back to sign in</a> : <Link className="back-link self-start" href="/login">← Back to sign in</Link>}
    </Card>
  </main>;
}
export function Status({ status }: { status: string }) { return <span className={`status ${status}`}><span />{{ new: 'New', open: 'Open', pending_customer: 'Pending customer', resolved: 'Resolved', closed: 'Closed' }[status] || status}</span>; }
export function DateLabel({ date }: { date: Date }) { return <time dateTime={date.toISOString()}>{date.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })} UTC</time>; }
