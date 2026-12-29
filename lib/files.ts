import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { PoolClient } from 'pg';
import { rateLimit } from './auth.ts';
import { transaction } from './db.ts';
import { accessibleTicket, authorized } from './resolve.ts';
import { AppError, uuid } from './security.ts';
import { writableTicket } from './collaboration.ts';

export const fileLimit = 262144;
export type SafeFile = { filename: string; type: string; content: Buffer };
const fileTypes: Record<string, string> = { txt: 'text/plain', pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
let parsers = 0;
async function validateBinary(file: SafeFile) {
  if (parsers >= 2) throw new AppError('File validation is busy. Please retry.', 503);
  parsers++;
  try {
    // Keep the packaged parser native: bundling a Worker rewrites PDF.js module
    // resolution and its font/worker asset paths. Assets are traced explicitly.
    const { Worker } = await import(/* webpackIgnore: true */ 'node:worker_threads');
    const valid = await new Promise<boolean>(resolve => {
      const worker = new Worker(join(process.cwd(), 'lib/file-validator.mjs'), { workerData: { type: file.type, content: file.content }, resourceLimits: { maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 }, env: {}, execArgv: [] });
      const timer = setTimeout(() => { void worker.terminate().then(() => resolve(false)); }, 5000);
      worker.once('message', value => { clearTimeout(timer); worker.removeAllListeners('exit'); void worker.terminate().then(() => resolve(value === true)); });
      worker.once('error', () => { clearTimeout(timer); resolve(false); });
      worker.once('exit', () => { clearTimeout(timer); resolve(false); });
    });
    if (!valid) throw new AppError('This file is damaged, or it is not a real PDF, JPEG or PNG.', 415);
  } finally { parsers--; }
}
export async function validateFile(file: SafeFile) {
  const extension = file.filename.split('.').pop()?.toLowerCase() || '';
  if (!/^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,75}\.(txt|pdf|jpe?g|png)$/i.test(file.filename) || file.filename.length > 80 || file.filename.includes('..') || fileTypes[extension] !== file.type) throw new AppError('Use TXT, PDF, JPEG or PNG with a matching type and simple filename.', 415);
  if (!file.content.length || file.content.length > fileLimit) throw new AppError('Files must contain 1–262144 bytes (256 KiB).', 413);
  if (file.type === 'text/plain') {
    let body: string;
    try { body = new TextDecoder('utf-8', { fatal: true }).decode(file.content); } catch { throw new AppError('The file must be valid UTF-8 text.', 415); }
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(body) || /<\s*[!?a-z/]|^#!|\bEICAR-STANDARD-ANTIVIRUS-TEST-FILE\b/i.test(body)) throw new AppError('Active markup, scripts, control characters and unsafe test files are not supported.', 415);
  } else await validateBinary(file);
  return createHash('sha256').update(file.content).digest('hex');
}
export async function storeFile(client: PoolClient, tenant: string, ticket: string, message: string, author: string, id: string, file: SafeFile) {
  const destination = (await client.query('SELECT merged_into FROM tickets WHERE tenant_id=$1 AND id=$2 AND archived_at IS NULL FOR UPDATE', [tenant, ticket])).rows[0];
  if (!destination) throw new AppError('Ticket not found.', 404);
  writableTicket(destination);
  const checksum = await validateFile(file);
  uuid(id);
  const existing = (await client.query('SELECT * FROM attachments WHERE id=$1', [id])).rows[0];
  if (existing) {
    if (existing.tenant_id !== tenant || existing.ticket_id !== ticket || existing.message_id !== message || existing.author_id !== author || existing.filename !== file.filename || existing.content_type !== file.type || existing.checksum !== checksum) throw new AppError('This file submission key was already used.', 409);
    return id;
  }
  const count = (await client.query(`SELECT count(*)::int total,count(*) FILTER (WHERE message_id=$3)::int message FROM attachments WHERE tenant_id=$1 AND ticket_id=$2`, [tenant, ticket, message])).rows[0];
  if (count.total >= 100 || count.message >= 5) throw new AppError('File limit reached: five per message and 100 per ticket.', 409);
  await client.query(`INSERT INTO attachments(id,tenant_id,ticket_id,message_id,author_id,filename,content_type,content,checksum)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [id, tenant, ticket, message, author, file.filename, file.type, file.content, checksum]);
  return id;
}
export async function uploadFile(session: string | undefined, input: { ticket: string; message: string; id: string; file: SafeFile }) {
  const authenticated = await transaction(client => authorized(client, session));
  await rateLimit(`upload:${authenticated.tenant_id}:${authenticated.id}`, 30);
  return transaction(async client => {
    const user = await authorized(client, session, true);
    const ticket = await accessibleTicket(client, user, input.ticket, true);
    writableTicket(ticket);
    const message = (await client.query('SELECT * FROM messages WHERE tenant_id=$1 AND ticket_id=$2 AND id=$3', [user.tenant_id, ticket.id, uuid(input.message)])).rows[0];
    if (!message || message.author_id !== user.id || (message.private && user.role === 'customer')) throw new AppError('Only the author can attach files to an accessible message.', 404);
    if (ticket.status === 'closed') throw new AppError('Closed conversations are read-only.', 409);
    return storeFile(client, user.tenant_id, ticket.id, message.id, user.id, input.id, input.file);
  });
}
export async function downloadFile(session: string | undefined, id: string) {
  return transaction(async client => {
    const user = await authorized(client, session);
    const file = (await client.query(`SELECT a.*,m.private FROM attachments a JOIN messages m
      ON m.tenant_id=a.tenant_id AND m.ticket_id=a.ticket_id AND m.id=a.message_id WHERE a.tenant_id=$1 AND a.id=$2`, [user.tenant_id, uuid(id)])).rows[0];
    if (!file || file.archived_at || (file.private && user.role === 'customer')) throw new AppError('File not found.', 404);
    await accessibleTicket(client, user, file.ticket_id);
    return { filename: file.filename as string, type: file.content_type as string, content: file.content as Buffer };
  });
}
