import { AppError } from './security.ts';

export async function boundedBody(request: Request | Response, maximum: number) {
  const reader = request.body?.getReader();
  if (!reader) throw new AppError('Request body is missing.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.length;
    if (size > maximum) { await reader.cancel(); throw new AppError('Request body is too large.', 413); }
    chunks.push(part.value);
  }
  return Buffer.concat(chunks);
}
export function requestError(error: unknown) {
  return Response.json({ error: error instanceof AppError ? error.message : 'Neander Customer Help Desk could not complete this request.' }, { status: error instanceof AppError ? error.status : 503, headers: { 'Cache-Control': 'private, no-store' } });
}
