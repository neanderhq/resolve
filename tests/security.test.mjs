import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateOrigin, cookieOptions, hashPassword, verifyPassword, email, password, uuid, workspace } from '../lib/security.ts';

test('origin checks reject missing, cross-site, malformed and insecure production origins', () => {
  assert.doesNotThrow(() => validateOrigin('https://resolve.example', 'https://resolve.example'));
  assert.doesNotThrow(() => validateOrigin('http://127.0.0.1:3000', 'http://127.0.0.1:3000'));
  for (const origin of [null, 'https://evil.example', 'null', 'https://resolve.example.evil']) assert.throws(() => validateOrigin(origin, 'https://resolve.example'));
  for (const expected of ['http://resolve.example', 'ftp://localhost', 'file:///', 'not-a-url', 'https://resolve.example/path']) assert.throws(() => validateOrigin(expected, expected));
});
test('session cookies are HttpOnly, same-site, path-scoped and secure by default', () => {
  const previous = process.env.APP_ORIGIN;
  process.env.APP_ORIGIN = 'https://resolve.example';
  assert.deepEqual(cookieOptions(), { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 604800 });
  process.env.APP_ORIGIN = 'http://127.0.0.1:3000'; assert.equal(cookieOptions().secure, false);
  if (previous === undefined) delete process.env.APP_ORIGIN; else process.env.APP_ORIGIN = previous;
});
test('scrypt hashes are salted and verify passwords without normalizing whitespace', async () => {
  const secret = '  A safe synthetic passphrase  ', hash = await hashPassword(secret), second = await hashPassword(secret);
  assert.notEqual(hash, second); assert.ok(!hash.includes(secret));
  assert.equal(await verifyPassword(secret, hash), true);
  assert.equal(await verifyPassword(secret.trim(), hash), false);
  assert.equal(await verifyPassword(secret, null), false);
});
test('password checks beyond two at once wait for their turn instead of failing', async () => {
  const secret = 'A safe synthetic passphrase', hash = await hashPassword(secret);
  assert.deepEqual(await Promise.all(Array.from({ length: 6 }, () => verifyPassword(secret, hash))), Array(6).fill(true));
  // Inside a transaction nobody waits: with both places taken it answers at once.
  const both = [verifyPassword(secret, hash), verifyPassword(secret, hash)];
  await assert.rejects(hashPassword(secret, false), { status: 429 });
  assert.deepEqual(await Promise.all(both), [true, true]);
  // The queue is short, and afterwards everything works again.
  const crowd = await Promise.allSettled(Array.from({ length: 30 }, () => verifyPassword(secret, hash)));
  assert.ok(crowd.filter(item => item.status === 'rejected').length >= 8);
  assert.equal(await verifyPassword(secret, hash), true);
});
test('server validators bound and reject malformed inputs', () => {
  assert.equal(uuid('ABCDEF01-2345-4678-9ABC-DEF012345678'), 'abcdef01-2345-4678-9abc-def012345678');
  assert.equal(email(' Person@Example.invalid '), 'person@example.invalid');
  assert.throws(() => email('no-address')); assert.throws(() => password('short'));
  assert.throws(() => password('x'.repeat(129))); assert.throws(() => uuid("' OR 1=1"));
  assert.throws(() => workspace('../other')); assert.equal(workspace('Acme-Support'), 'acme-support');
});
