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
async function derive(secret: string, salt: string): Promise<Buffer> {
  if (activeHashes >= 2) throw new AppError('Resolve is busy securing another sign-in. Please try again shortly.', 429);
  activeHashes++;
  try {
    return await new Promise<Buffer>((resolve, reject) => scrypt(secret, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key)));
  } finally { activeHashes--; }
}
export async function hashPassword(value: string) {
  password(value);
  const salt = randomBytes(16).toString('hex');
  return `scrypt-v1$${salt}$${(await derive(value, salt)).toString('hex')}`;
}
export async function verifyPassword(value: string, stored: string | null) {
  const [version, salt, expected] = (stored || `scrypt-v1$${'0'.repeat(32)}$${'0'.repeat(128)}`).split('$');
  if (version !== 'scrypt-v1' || !salt || !expected || expected.length !== 128) return false;
  const actual = await derive(value, salt);
  return timingSafeEqual(actual, Buffer.from(expected, 'hex')) && stored !== null;
}
export const token = () => randomBytes(32).toString('hex');
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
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

export function trustedAuthSource(headers: Headers) {
  // Enable only when the ingress overwrites this header on every path to the app.
  const header = process.env.RESOLVE_TRUSTED_CLIENT_IP_HEADER;
  if (!header) return undefined;
  const address = headers.get(header)?.trim() ?? '';
  if (isIP(address) === 4) return address;
  if (isIP(address) === 6 && !address.includes('%')) {
    const canonical = new URL('http://[' + address + ']').hostname.slice(1, -1);
    // Treat IPv4-mapped IPv6 addresses as the same source as their IPv4 address.
    const mapped = /^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/.exec(canonical);
    if (!mapped) return canonical;
    const high = Number.parseInt(mapped[1], 16), low = Number.parseInt(mapped[2], 16);
    return [high >> 8, high & 255, low >> 8, low & 255].join('.');
  }
  throw new AppError('Resolve could not establish a trusted request source.', 503);
}
