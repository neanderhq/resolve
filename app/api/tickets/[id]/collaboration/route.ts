import { NextRequest, NextResponse } from 'next/server';
import { collaborationData, mutate } from '../../../../../lib/resolve.ts';
import { AppError, SESSION_COOKIE, validateOrigin } from '../../../../../lib/security.ts';
import { boundedBody, requestError } from '../../../../../lib/http.ts';

export const runtime = 'nodejs';
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    validateOrigin(request.headers.get('origin'));
    const { id } = await context.params;
    const input = new URLSearchParams((await boundedBody(request, 1000)).toString('utf8'));
    await mutate(request.cookies.get(SESSION_COOKIE)?.value, 'presence', { ticket_id: id, actor_id: input.get('actor_id') });
    return NextResponse.json({ message: 'Presence refreshed.' }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return requestError(error); }
}
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    return NextResponse.json(await collaborationData(request.cookies.get(SESSION_COOKIE)?.value, id), { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof AppError ? error.message : 'Collaboration is temporarily unavailable.' }, { status: error instanceof AppError ? error.status : 503, headers: { 'Cache-Control': 'private, no-store' } });
  }
}
