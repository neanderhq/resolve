import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { PoolClient } from 'pg';
import { rateLimit, type Actor } from './auth.ts';
import { transaction } from './db.ts';
import { accessibleTicket, authorized } from './resolve.ts';
import { fileKinds, fileLimit, filesPerMessage } from './file-rules.ts';
import { AppError, uuid } from './security.ts';
import { writableTicket } from './collaboration.ts';

export { fileLimit };
export type SafeFile = { filename: string; type: string; content: Buffer };
/** What the check found out. Pictures also come back small, for the conversation. */
export type Checked = { checksum: string; preview: Buffer | null };
type Verdict = { ok: boolean; reason?: 'size' | 'pages' | 'time'; preview?: Uint8Array };
const reasons = {
  size: 'This picture has more than 25 megapixels. Make it smaller and add it again.',
  pages: 'This PDF has more than 500 pages. Split it and add the part that matters.',
  time: 'This file took too long to check. Try a smaller one.',
};
const dailyLimit = 209715200;
let parsers = 0;
async function validateBinary(file: SafeFile) {
  // Two at a time. A third one waits its turn instead of failing.
  for (let round = 0; parsers >= 2 && round < 100; round++) await new Promise(resolve => setTimeout(resolve, 200));
  if (parsers >= 2) throw new AppError('Many files are being checked right now. Please try again in a moment.', 503);
  parsers++;
  try {
    // Keep the packaged parser native: bundling a Worker rewrites PDF.js module
    // resolution and its font/worker asset paths. Assets are traced explicitly.
    const { Worker } = await import(/* webpackIgnore: true */ 'node:worker_threads');
    const verdict = await new Promise<Verdict>(resolve => {
      const worker = new Worker(join(process.cwd(), 'lib/file-validator.mjs'), { workerData: { type: file.type, content: file.content }, resourceLimits: { maxOldGenerationSizeMb: 192, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 }, env: {}, execArgv: [] });
      const timer = setTimeout(() => { worker.removeAllListeners('exit'); void worker.terminate().then(() => resolve({ ok: false, reason: 'time' })); }, 20000);
      worker.once('message', (value: Verdict) => { clearTimeout(timer); worker.removeAllListeners('exit'); void worker.terminate().then(() => resolve(value)); });
      worker.once('error', () => { clearTimeout(timer); resolve({ ok: false }); });
      worker.once('exit', () => { clearTimeout(timer); resolve({ ok: false }); });
    });
    if (!verdict.ok) throw new AppError(verdict.reason ? reasons[verdict.reason] : 'This file is damaged, or it is not a real PDF, JPEG or PNG.', 415);
    return verdict.preview ? Buffer.from(verdict.preview) : null;
  } finally { parsers--; }
}
export async function checkFile(file: SafeFile): Promise<Checked> {
  const extension = file.filename.split('.').pop()?.toLowerCase() || '';
  if (!/^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,75}\.(txt|pdf|jpe?g|png)$/i.test(file.filename) || file.filename.length > 80 || file.filename.includes('..') || fileKinds[extension] !== file.type) throw new AppError('Use TXT, PDF, JPEG or PNG with a matching type and simple filename.', 415);
  if (!file.content.length || file.content.length > fileLimit) throw new AppError('A file can have up to 10 MB, and it cannot be empty.', 413);
  let preview: Buffer | null = null;
  if (file.type === 'text/plain') {
    let body: string;
    try { body = new TextDecoder('utf-8', { fatal: true }).decode(file.content); } catch { throw new AppError('The file must be valid UTF-8 text.', 415); }
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(body) || /<\s*[!?a-z/]|^#!|\bEICAR-STANDARD-ANTIVIRUS-TEST-FILE\b/i.test(body)) throw new AppError('Active markup, scripts, control characters and unsafe test files are not supported.', 415);
  } else preview = await validateBinary(file);
  return { checksum: createHash('sha256').update(file.content).digest('hex'), preview };
}
export const validateFile = async (file: SafeFile) => (await checkFile(file)).checksum;

async function roomFor(client: PoolClient, tenant: string, ticket: string, message: string, more: number) {
  const count = (await client.query(`SELECT count(*)::int total,count(*) FILTER (WHERE message_id=$3)::int message FROM attachments WHERE tenant_id=$1 AND ticket_id=$2`, [tenant, ticket, message])).rows[0];
  if (count.total + more > 100 || count.message + more > filesPerMessage) throw new AppError('File limit reached: five per message and 100 per ticket.', 409);
}
/** Checking takes a while, so callers who can do it before they hold any lock pass `checked`. */
export async function storeFile(client: PoolClient, tenant: string, ticket: string, message: string, author: string, id: string, file: SafeFile, checked?: Checked) {
  const destination = (await client.query('SELECT merged_into FROM tickets WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL FOR UPDATE', [tenant, ticket])).rows[0];
  if (!destination) throw new AppError('Ticket not found.', 404);
  writableTicket(destination);
  const { checksum, preview } = checked ?? await checkFile(file);
  uuid(id);
  const existing = (await client.query('SELECT tenant_id,ticket_id,message_id,author_id,filename,content_type,checksum FROM attachments WHERE id=$1', [id])).rows[0];
  if (existing) {
    if (existing.tenant_id !== tenant || existing.ticket_id !== ticket || existing.message_id !== message || existing.author_id !== author || existing.filename !== file.filename || existing.content_type !== file.type || existing.checksum !== checksum) throw new AppError('This file submission key was already used.', 409);
    return id;
  }
  await roomFor(client, tenant, ticket, message, 1);
  await client.query(`INSERT INTO attachments(id,tenant_id,ticket_id,message_id,author_id,filename,content_type,content,checksum,preview)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [id, tenant, ticket, message, author, file.filename, file.type, file.content, checksum, preview]);
  return id;
}
/** Asked before the file itself is read, so nobody can make the server hold large uploads for nothing. */
export async function mayUpload(session: string | undefined) {
  const user = await transaction(client => authorized(client, session));
  await rateLimit(`upload:${user.tenant_id}:${user.id}`, 60);
}
async function withinDailyLimit(client: PoolClient, user: Actor, bytes: number) {
  const { rows: [{ used }] } = await client.query<{ used: number }>(`SELECT coalesce(sum(bytes),0)::float8 used FROM (
    SELECT octet_length(content) bytes FROM attachments WHERE tenant_id=$1 AND author_id=$2 AND created_at>now()-interval '1 day'
    UNION ALL SELECT octet_length(content) FROM pending_files WHERE tenant_id=$1 AND author_id=$2 AND created_at>now()-interval '1 day') files`, [user.tenant_id, user.id]);
  if (used + bytes > dailyLimit) throw new AppError('You added more than 200 MB of files in one day. Try again tomorrow.', 429);
}
/** A file added after its message was sent. */
export async function uploadFile(session: string | undefined, input: { ticket: string; message: string; id: string; file: SafeFile }) {
  const checked = await checkFile(input.file);
  return transaction(async client => {
    const user = await authorized(client, session, true);
    const ticket = await accessibleTicket(client, user, input.ticket, true);
    writableTicket(ticket);
    const message = (await client.query('SELECT id,author_id,private FROM messages WHERE tenant_id=$1 AND ticket_id=$2 AND id=$3', [user.tenant_id, ticket.id, uuid(input.message)])).rows[0];
    if (!message || message.author_id !== user.id || (message.private && user.role === 'customer')) throw new AppError('Only the author can attach files to an accessible message.', 404);
    if (ticket.status === 'closed') throw new AppError('Closed conversations are read-only.', 409);
    await withinDailyLimit(client, user, input.file.content.length);
    return storeFile(client, user.tenant_id, ticket.id, message.id, user.id, input.id, input.file, checked);
  });
}
export const dropOldFiles = (client: Pick<PoolClient, 'query'>) => client.query("DELETE FROM pending_files WHERE created_at<now()-interval '1 day'");
/** A file for a message that is still being written. It belongs to its author alone until the message is sent. */
export async function holdFile(session: string | undefined, id: string, file: SafeFile) {
  const { checksum, preview } = await checkFile(file);
  return transaction(async client => {
    const user = await authorized(client, session);
    const taken = (await client.query(`SELECT author_id,checksum,filename FROM pending_files WHERE id=$1 UNION ALL SELECT NULL,NULL,NULL FROM attachments WHERE id=$1`, [uuid(id)])).rows[0];
    if (taken) {
      if (taken.author_id !== user.id || taken.checksum !== checksum || taken.filename !== file.filename) throw new AppError('This file submission key was already used.', 409);
      return id;
    }
    await dropOldFiles(client);
    await withinDailyLimit(client, user, file.content.length);
    await client.query(`INSERT INTO pending_files(id,tenant_id,author_id,filename,content_type,content,preview,checksum) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, user.tenant_id, user.id, file.filename, file.type, file.content, preview, checksum]);
    return id;
  });
}
export async function dropFile(session: string | undefined, id: string) {
  await transaction(async client => {
    const user = await authorized(client, session);
    await client.query('DELETE FROM pending_files WHERE tenant_id=$1 AND author_id=$2 AND id=$3', [user.tenant_id, user.id, uuid(id)]);
  });
}
export function fileIds(value: unknown) {
  if (!value) return [];
  let ids: unknown;
  try { ids = JSON.parse(String(value)); } catch { throw new AppError('Invalid files.'); }
  if (!Array.isArray(ids) || ids.length > filesPerMessage || new Set(ids).size !== ids.length) throw new AppError('One message holds up to five files.');
  return ids.map(id => uuid(id));
}
/** Moves the author's waiting files to the message that is being sent, all of them or none. */
export async function claimFiles(client: PoolClient, user: Actor, ticket: string, message: string, ids: string[]) {
  if (!ids.length) return;
  await roomFor(client, user.tenant_id, ticket, message, ids.length);
  const moved = await client.query(`INSERT INTO attachments(id,tenant_id,ticket_id,message_id,author_id,filename,content_type,content,preview,checksum,created_at)
    SELECT id,tenant_id,$3,$4,author_id,filename,content_type,content,preview,checksum,created_at FROM pending_files WHERE tenant_id=$1 AND author_id=$2 AND id=ANY($5::uuid[])`, [user.tenant_id, user.id, ticket, message, ids]);
  if (moved.rowCount !== ids.length) throw new AppError('A file is no longer waiting here, because files are kept for one day. Remove it and add it again.', 409);
  await client.query('DELETE FROM pending_files WHERE tenant_id=$1 AND author_id=$2 AND id=ANY($3::uuid[])', [user.tenant_id, user.id, ids]);
}
export async function downloadFile(session: string | undefined, id: string, small = false) {
  return transaction(async client => {
    const user = await authorized(client, session);
    const file = (await client.query<{ ticket_id: string; filename: string; content_type: string; archived_at: Date | null; private: boolean; small: boolean }>(`SELECT a.ticket_id,a.filename,a.content_type,a.archived_at,m.private,(a.preview IS NOT NULL AND $3) small FROM attachments a JOIN messages m
      ON m.tenant_id=a.tenant_id AND m.ticket_id=a.ticket_id AND m.id=a.message_id WHERE a.tenant_id=$1 AND a.id=$2`, [user.tenant_id, uuid(id), small])).rows[0];
    if (!file || file.archived_at || (file.private && user.role === 'customer')) throw new AppError('File not found.', 404);
    await accessibleTicket(client, user, file.ticket_id);
    // The bytes come last, once this person may have them.
    const { content } = (await client.query<{ content: Buffer }>(`SELECT ${file.small ? 'preview' : 'content'} content FROM attachments WHERE tenant_id=$1 AND id=$2`, [user.tenant_id, id])).rows[0];
    return { filename: file.filename, type: file.small ? 'image/webp' : file.content_type, content };
  });
}
