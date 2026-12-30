import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect, notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { AuthFrame as HouseAuthFrame, AuthMessage, PasswordField } from '@/components/house/auth';
import { asksWorkspace, firstSetupAvailable } from '../lib/auth.ts';
import { AppError, SESSION_COOKIE } from '../lib/security.ts';
import { ActionForm, SubmitButton } from './forms';

export { DateLabel, Status } from './status';
export const sessionToken = async () => (await cookies()).get(SESSION_COOKIE)?.value;
export function handlePageError(error: unknown): never {
  if (error instanceof AppError && error.status === 401) redirect('/login?session=ended');
  if (error instanceof AppError && [400, 403, 404].includes(error.status)) notFound();
  throw error;
}
/** Only for a database that holds several companies. Everywhere else the server knows which one it is. */
export async function WorkspaceField() {
  return await asksWorkspace().catch(() => false) ? <div data-auth-field=""><label htmlFor="workspace">Business workspace</label><input id="workspace" name="workspace" autoComplete="organization" maxLength={63} autoCapitalize="none" spellCheck={false} required /></div> : null;
}
export async function SignIn({ reset = false, ended = false }: { reset?: boolean; ended?: boolean }) {
  const setupAvailable = await firstSetupAvailable().catch(() => false);
  return <HouseAuthFrame title="Welcome back" headingId="sign-in" description="Sign in with your email address and password." footer="New here? Ask your administrator for access."
    options={setupAvailable ? <Link data-action="secondary" href="/setup">Set up Neander Customer Help Desk</Link> : undefined}>
    {!process.env.DATABASE_URL && <AuthMessage kind="notice">Workspace setup is needed. Your administrator must connect the database, apply migrations and create the first administrator. No demo accounts are enabled.</AuthMessage>}
    {reset && <AuthMessage kind="notice">Password updated. Sign in with your new password.</AuthMessage>}
    {ended && <AuthMessage kind="notice">Your session ended. Please sign in again.</AuthMessage>}
    <ActionForm operation="login" layout="account" actions={<SubmitButton pending="Signing in…">Sign in</SubmitButton>}>
      <WorkspaceField />
      <div data-auth-field=""><label htmlFor="email">Email address</label><input id="email" name="email" type="email" autoComplete="username" maxLength={254} required /></div>
      <PasswordField autoComplete="current-password" maxLength={128}><Link data-auth-link="" href="/recover">Forgot password?</Link></PasswordField>
    </ActionForm>
  </HouseAuthFrame>;
}
export function AuthFrame({ title, description, children, focusSignIn = false }: { title: string; description: string; children?: ReactNode; focusSignIn?: boolean }) {
  return <HouseAuthFrame title={title} description={description} footer={focusSignIn ? <a href="/login#sign-in">Back to sign in</a> : <Link href="/login">Back to sign in</Link>}>{children}</HouseAuthFrame>;
}
