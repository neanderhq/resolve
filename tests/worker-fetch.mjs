import assert from 'node:assert/strict';

assert.equal(process.env.RESOLVE_ISOLATED_TEST, '1');
assert.equal(process.env.RESEND_API_KEY, 'synthetic-worker-only');
const request = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  assert.equal(url, 'https://api.resend.com/emails');
  assert.equal(options.method, 'POST');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers.Authorization, 'Bearer synthetic-worker-only');
  return request(process.env.WORKER_TEST_STUB, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': options.headers['Idempotency-Key'] },
    body: options.body, signal: options.signal, redirect: 'error',
  });
};
