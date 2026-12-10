import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { isIP } from 'node:net';

export class AppError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
export function text(value: unknown, label: string, maximum = 200, minimum = 1) {
  if (typeof value !== 'string' || value.trim().length < minimum || value.length > maximum) throw new AppError(`${label} must contain ${minimum}–${maximum} characters.`);
  return value.trim();
}
export function email(value: unknown) {
  const result = text(value, 'Email', 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result)) throw new AppError('Enter a valid email address.');
  return result;
}
export function uuid(value: unknown) {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value)) throw new AppError('Invalid record reference.');
  return value.toLowerCase();
}
export function choice<Value extends string>(value: unknown, allowed: readonly Value[]): Value {
  if (!allowed.includes(value as Value)) throw new AppError('Invalid selection.');
  return value as Value;
}
export function workspace(value: unknown) {
  const result = text(value, 'Business workspace', 63).toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(result)) throw new AppError('Use a business workspace ID of 2–63 letters, numbers or hyphens.');
  return result;
}
export function password(value: unknown) {
  if (typeof value !== 'string' || value.length < 12 || value.length > 128) throw new AppError('Use a password of 12–128 characters.');
  return value;
}
let activeHashes = 0;
let verifyingPassword = false;
const waitingVerifications = new Map<string | undefined, () => void>();
const hashBusy = () => new AppError('Resolve is busy securing another sign-in. Please try again shortly.', 429);

function startNextVerification() {
  if (verifyingPassword || activeHashes >= 2) return;
  const next = waitingVerifications.entries().next().value;
  if (!next) return;
  const [source, start] = next;
  waitingVerifications.delete(source);
  verifyingPassword = true;
  start();
}

async function derive(secret: string, salt: string): Promise<Buffer> {
  if (activeHashes >= 2) throw hashBusy();
  activeHashes++;
  try {
    return await new Promise<Buffer>((resolve, reject) => scrypt(secret, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key)));
  } finally {
    activeHashes--;
    startNextVerification();
  }
}
export async function hashPassword(value: string) {
  password(value);
  const salt = randomBytes(16).toString('hex');
  return `scrypt-v1$${salt}$${(await derive(value, salt)).toString('hex')}`;
}
export async function verifyPassword(value: string, stored: string | null, allocation?: string, signal?: AbortSignal) {
  const [version, salt, expected] = (stored || `scrypt-v1$${'0'.repeat(32)}$${'0'.repeat(128)}`).split('$');
  if (signal?.aborted || version !== 'scrypt-v1' || !salt || !/^[a-f0-9]{128}$/i.test(expected ?? '')) return false;
  // Unknown accounts can use an idle verification slot without taking a queue entry from a real account.
  if (stored === null && (verifyingPassword || waitingVerifications.size || activeHashes >= 2)) return false;
  // All password checks share one slot and each allocation may queue one check.
  if (waitingVerifications.has(allocation) || waitingVerifications.size >= 8) throw hashBusy();
  const actual = await new Promise<Buffer | null>((resolve, reject) => {
    const abort = () => {
      if (waitingVerifications.get(allocation) === start) waitingVerifications.delete(allocation);
      resolve(null);
    };
    const start = () => {
      void derive(value, salt).then(resolve, reject).finally(() => {
        signal?.removeEventListener('abort', abort);
        verifyingPassword = false;
        startNextVerification();
      });
    };
    signal?.addEventListener('abort', abort, { once: true });
    waitingVerifications.set(allocation, start);
    startNextVerification();
  });
  return actual !== null && !signal?.aborted && timingSafeEqual(actual, Buffer.from(expected, 'hex')) && stored !== null;
}
export const token = () => randomBytes(32).toString('hex');
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export function trustedAuthSource(headers: Headers, header = process.env.RESOLVE_TRUSTED_CLIENT_IP_HEADER) {
  // Configure this only when the ingress overwrites the header with a single client IP.
  if (!header) return undefined;
  const value = headers.get(header)?.trim() ?? '';
  if (value.includes('%')) return 'unknown';
  const family = isIP(value);
  if (family === 6) return new URL(`http://[${value}]`).hostname;
  return family === 4 ? value : 'unknown';
}
export function validateOrigin(origin: string | null, expected = process.env.APP_ORIGIN) {
  if (!expected) throw new AppError('APP_ORIGIN is not configured. Ask the administrator to finish setup.', 503);
  let canonical: URL;
  try { canonical = new URL(expected); } catch { throw new AppError('APP_ORIGIN is invalid.', 503); }
  const localHttp = canonical.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(canonical.hostname);
  if (canonical.origin !== expected || (canonical.protocol !== 'https:' && !localHttp)) throw new AppError('APP_ORIGIN must be an HTTPS origin (HTTP is allowed only on localhost).', 503);
  if (origin !== canonical.origin) throw new AppError('This request did not come from your Resolve workspace. Reload and try again.', 403);
}
export function cookieOptions() {
  return { httpOnly: true, secure: !process.env.APP_ORIGIN?.startsWith('http://'), sameSite: 'lax' as const, path: '/', maxAge: 60 * 60 * 24 * 7 };
}
export const SESSION_COOKIE = 'resolve_session';
