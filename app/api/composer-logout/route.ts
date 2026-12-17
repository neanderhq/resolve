import { type NextRequest, NextResponse } from 'next/server.js';
import { COMPOSER_BROWSER_COOKIE, bindComposerBrowser, composerBrowserMaxAge, composerBrowserToken, composerLogoutSnapshot } from '../../../lib/composer-logout-server.ts';
import { transaction } from '../../../lib/db.ts';
import { SESSION_COOKIE, cookieOptions } from '../../../lib/security.ts';

export async function GET(request: NextRequest) {
  const headers = { 'Cache-Control': 'private, no-store' };
  try {
    const fromTab = composerBrowserToken(request.headers.get('X-Resolve-Composer-Browser') ?? undefined);
    const fromCookie = composerBrowserToken(request.cookies.get(COMPOSER_BROWSER_COOKIE)?.value);
    const known = await composerLogoutSnapshot(fromTab ?? fromCookie);
    if (known) return NextResponse.json(known, { headers });
    if (fromTab) return NextResponse.json({}, { status: 409, headers });
    const session = request.cookies.get(SESSION_COOKIE)?.value;
    const bound = session && await transaction(client => bindComposerBrowser(client, session));
    const snapshot = await composerLogoutSnapshot(bound || undefined);
    if (!snapshot) return NextResponse.json({}, { status: 409, headers });
    const response = NextResponse.json(snapshot, { headers });
    response.cookies.set(COMPOSER_BROWSER_COOKIE, snapshot.browser, { ...cookieOptions(), maxAge: composerBrowserMaxAge });
    return response;
  } catch {
    return NextResponse.json({}, { status: 503, headers });
  }
}
