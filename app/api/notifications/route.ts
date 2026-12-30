import { NextRequest, NextResponse } from 'next/server';
import { requestError } from '../../../lib/http.ts';
import { notificationData } from '../../../lib/resolve.ts';
import { SESSION_COOKIE } from '../../../lib/security.ts';

export const runtime = 'nodejs';
export async function GET(request: NextRequest) {
  try {
    const { notifications } = await notificationData(request.cookies.get(SESSION_COOKIE)?.value);
    return NextResponse.json({ notifications }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return requestError(error); }
}
