import type { NextRequest } from 'next/server';
import { reportExport } from '../../../../lib/reports.ts';
import { requestError } from '../../../../lib/http.ts';
import { SESSION_COOKIE, choice, validateOrigin } from '../../../../lib/security.ts';

export async function POST(request: NextRequest) {
  try {
    validateOrigin(request.headers.get('origin'));
    const kind = choice(request.nextUrl.searchParams.get('kind') ?? 'tickets', ['tickets', 'summary']);
    const body = await reportExport(request.cookies.get(SESSION_COOKIE)?.value, request.nextUrl.searchParams.get('page') ?? '1', kind);
    return new Response(body, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="resolve-${kind}.csv"`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
  } catch (error) { return requestError(error); }
}
