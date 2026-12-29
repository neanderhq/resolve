import { NextRequest } from 'next/server';
import { fileLimit, holdFile, mayUpload, uploadFile } from '../../../lib/files.ts';
import { boundedBody, requestError } from '../../../lib/http.ts';
import { AppError, SESSION_COOKIE, validateOrigin } from '../../../lib/security.ts';

export const runtime = 'nodejs';
export async function POST(request: NextRequest) {
  try {
    validateOrigin(request.headers.get('origin'));
    const session = request.cookies.get(SESSION_COOKIE)?.value;
    if (!session) throw new AppError('Please sign in to continue.', 401);
    const contentType = request.headers.get('content-type') || '';
    if (!contentType.startsWith('multipart/form-data;')) throw new AppError('Use a file upload form.', 415);
    await mayUpload(session);
    const bytes = await boundedBody(request, fileLimit + 8192);
    const form = await new Request('http://localhost', { method: 'POST', headers: { 'content-type': contentType }, body: new Uint8Array(bytes) }).formData();
    for (const key of form.keys()) if (!['file', 'ticket', 'message', 'id'].includes(key) || form.getAll(key).length !== 1) throw new AppError('Invalid upload form.');
    if (form.has('ticket') !== form.has('message')) throw new AppError('Invalid upload form.');
    const file = form.get('file');
    if (!(file instanceof File)) throw new AppError('Choose a file.');
    const key = String(form.get('id')), sent = { filename: file.name, type: file.type, content: Buffer.from(await file.arrayBuffer()) };
    // Without a message it waits for the one its author is writing.
    const id = form.has('message') ? await uploadFile(session, { ticket: String(form.get('ticket')), message: String(form.get('message')), id: key, file: sent }) : await holdFile(session, key, sent);
    return Response.json({ id }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { return requestError(error); }
}
