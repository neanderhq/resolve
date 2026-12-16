import { type NextRequest, NextResponse } from 'next/server.js';
import { COMPOSER_BROWSER_COOKIE, composerBrowserToken, composerLogoutGenerations } from '../../../lib/composer-logout-server.ts';

export async function GET(request: NextRequest) {
  const headers = { 'Cache-Control': 'private, no-store' };
  const browser = composerBrowserToken(request.cookies.get(COMPOSER_BROWSER_COOKIE)?.value);
  try {
    return NextResponse.json(await composerLogoutGenerations(browser), { headers });
  } catch {
    return NextResponse.json({}, { status: 503, headers });
  }
}
