import { type NextRequest, NextResponse } from 'next/server.js';
import { completeFirstSetup, requestFirstSetupLink, changePassword, invitationState, signIn, signOut, requestRecovery, resetPassword } from '../../../../lib/auth.ts';
import { issueInvitation, mutate, slaPolicyData } from '../../../../lib/resolve.ts';
import { enableManagedAutomation } from '../../../../lib/managed-automation.ts';
import { markSchedule } from '../../../../lib/schedule-status.ts';
import { AppError, cookieOptions, SESSION_COOKIE, validateOrigin } from '../../../../lib/security.ts';
import { COMPOSER_BROWSER_COOKIE, bindComposerBrowser, composerBrowserMaxAge, composerBrowserToken } from '../../../../lib/composer-logout-server.ts';
import { Overtaken } from '../../../../lib/overtaken.ts';
import { transaction } from '../../../../lib/db.ts';

export const runtime = 'nodejs';
export async function POST(request: NextRequest, context: { params: Promise<{ operation: string }> }) {
  try {
    validateOrigin(request.headers.get('origin'));
    if (!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) throw new AppError('Unsupported form format.', 415);
    const reader = request.body?.getReader();
    if (!reader) throw new AppError('Form data is missing.');
    const chunks: Uint8Array[] = []; let size = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > 256000) { await reader.cancel(); throw new AppError('This form is too large.', 413); }
      chunks.push(part.value);
    }
    const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
    const input: Record<string, unknown> = {};
    for (const [key, value] of params) {
      if (Object.hasOwn(input, key) || ['__proto__', 'constructor', 'prototype'].includes(key)) throw new AppError('Invalid form data.');
      input[key] = value;
    }
    const { operation } = await context.params;
    const session = request.cookies.get(SESSION_COOKIE)?.value;
    const browser = composerBrowserToken(request.cookies.get(COMPOSER_BROWSER_COOKIE)?.value);
    const pageBrowser = composerBrowserToken(typeof input.composer_browser === 'string' ? input.composer_browser : undefined);
    let redirect = '/';
    let newSession: string | undefined;
    if (operation === 'login') {
      newSession = await signIn(input);
      if (typeof input.return_to === 'string' && /^\/tickets\/[a-f0-9-]{36}$/.test(input.return_to)) redirect = input.return_to;
    }
    else if (operation === 'setup') { newSession = await completeFirstSetup(input); redirect = '/?setup=complete'; }
    else if (operation === 'setup-link') {
      await requestFirstSetupLink(input);
      return NextResponse.json({ message: 'If this is the publisher’s email, you’ll receive a sign-in link.' }, { headers: { 'Cache-Control': 'no-store' } });
    }
    else if (operation === 'invitation') return NextResponse.json(await invitationState(input), { headers: { 'Cache-Control': 'no-store' } });
    else if (operation === 'invite') {
      const invitation = await issueInvitation(session, input);
      return NextResponse.json(invitation ? { invitation } : { sent: true }, { headers: { 'Cache-Control': 'no-store' } });
    }
    else if (operation === 'enable-schedule') {
      const { user } = await slaPolicyData(session);
      await enableManagedAutomation(user.tenant_id);
      await markSchedule(user.tenant_id, 'enabled');
      redirect = '/settings/sla';
    }
    else if (operation === 'logout') {
      const composerLogout = await signOut(session, browser, input.composer_actor_id ?? null, pageBrowser);
      const options = cookieOptions();
      const response = NextResponse.json({
        redirect: '/login', composerLogouts: composerLogout?.notices ?? [], legacyActors: composerLogout?.legacyActors ?? [],
        signedOutAt: composerLogout?.signedOutAt,
      }, { headers: { 'Cache-Control': 'no-store' } });
      response.cookies.set(SESSION_COOKIE, '', { ...options, maxAge: 0 });
      if (composerLogout?.browser) response.cookies.set(COMPOSER_BROWSER_COOKIE, composerLogout.browser, { ...options, maxAge: composerBrowserMaxAge });
      return response;
    }
    else if (operation === 'recover') { await requestRecovery(input); return NextResponse.json({ message: 'If an active account matches, a recovery email has been requested. Check your inbox; delivery depends on your mail provider.' }, { headers: { 'Cache-Control': 'no-store' } }); }
    else if (operation === 'reset') { newSession = await resetPassword(input); redirect = newSession ? '/' : '/login?reset=done'; }
    else if (operation === 'own-password') { await changePassword(session, input); redirect = '/settings/profile'; }
    else {
      redirect = await mutate(session, operation, input);
      if (operation === 'save-draft') return NextResponse.json({ message: 'Draft saved to your account.', version: Number(input.draft_version) + 1 }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const response = NextResponse.json({ redirect }, { headers: { 'Cache-Control': 'no-store' } });
    if (newSession) {
      const issuedSession = newSession;
      const options = cookieOptions();
      const boundBrowser = await transaction(client => bindComposerBrowser(client, issuedSession, browser ?? pageBrowser));
      response.cookies.set(SESSION_COOKIE, issuedSession, options);
      if (boundBrowser) response.cookies.set(COMPOSER_BROWSER_COOKIE, boundBrowser, { ...options, maxAge: composerBrowserMaxAge });
    }
    if (operation === 'reset' && !newSession) response.cookies.set(SESSION_COOKIE, '', { ...cookieOptions(), maxAge: 0 });
    return response;
  } catch (error) {
    const duplicate = typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
    const status = error instanceof AppError ? error.status : duplicate ? 409 : 503;
    const message = error instanceof AppError ? error.message : duplicate ? 'That name or email already exists in this business.' : 'Neander Customer Help Desk could not complete this request. Ask your administrator to check the database connection and migrations.';
    return NextResponse.json({ error: message, ...(error instanceof Overtaken ? { next: error.next, what: error.what } : {}) }, { status, headers: { 'Cache-Control': 'no-store' } });
  }
}
