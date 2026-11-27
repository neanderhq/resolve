import { NextRequest } from 'next/server';
import { downloadFile } from '../../../../lib/files.ts';
import { requestError } from '../../../../lib/http.ts';
import { SESSION_COOKIE } from '../../../../lib/security.ts';

export const runtime = 'nodejs';
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const file = await downloadFile(request.cookies.get(SESSION_COOKIE)?.value, (await context.params).id);
    return new Response(new Uint8Array(file.content), { headers: { 'Content-Type': file.type === 'text/plain' ? 'text/plain; charset=utf-8' : file.type, 'Content-Disposition': `attachment; filename="${file.filename}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store', 'Content-Security-Policy': "default-src 'none'; sandbox" } });
  } catch (error) { return requestError(error); }
}
