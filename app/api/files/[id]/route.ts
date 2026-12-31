import { NextRequest } from 'next/server';
import { downloadFile, dropFile } from '../../../../lib/files.ts';
import { requestError } from '../../../../lib/http.ts';
import { SESSION_COOKIE, validateOrigin } from '../../../../lib/security.ts';

export const runtime = 'nodejs';
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const file = await downloadFile(request.cookies.get(SESSION_COOKIE)?.value, (await context.params).id, request.nextUrl.searchParams.has('small'));
    return new Response(new Uint8Array(file.content), { headers: { 'Content-Type': file.type === 'text/plain' ? 'text/plain; charset=utf-8' : file.type, 'Content-Disposition': `attachment; filename="${file.filename}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; sandbox" } });
  } catch (error) { return requestError(error); }
}
/** Takes back a file that was added to a message but not sent. */
export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    validateOrigin(request.headers.get('origin'));
    await dropFile(request.cookies.get(SESSION_COOKIE)?.value, (await context.params).id);
    return Response.json({ removed: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return requestError(error); }
}
