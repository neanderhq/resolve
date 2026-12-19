import assert from 'node:assert/strict';
import Module from 'node:module';
import { test } from 'node:test';
import { getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { sendPublisherLink, verifyPublisher } from '../lib/publisher.ts';

const runtime = 'https://runtime.example.invalid';
const origin = 'https://resolve.example.invalid';
const owner = 'owner@example.invalid';
const tenant = 'synthetic-tenant';
const previewHelper = '/runtime/preview-helper.cjs';

function publisherEnvironment(t) {
  const previous = process.env;
  t.after(() => { process.env = previous; });
  process.env = {
    ...previous,
    NEANDER_AUTH_CREDENTIAL_MODE: 'app-pass',
    NEANDER_AUTH_FIRST_PUBLISHER_URL: runtime + '/cloud/auth/first-publisher',
    NEANDER_PUBLISHED_RUNTIME_URL: runtime + ':443',
    NEANDER_AUTH_PROJECT_ID: 'demo-resolve-publisher',
    NEANDER_AUTH_TENANT_ID: tenant,
    NEANDER_AUTH_API_KEY: 'resolve-fixture-key',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  };
  delete process.env.NEANDER_PREVIEW_ACCOUNT_LINK_HELPER;
}

function mockMountedHelper(t, path, exports) {
  const nativeRequire = Module.prototype.require;
  t.mock.method(Module.prototype, 'require', function (name) {
    if (this.filename === '/run/secrets/package.json' && name === path) return exports;
    return nativeRequire.call(this, name);
  });
}

test('published setup uses the mounted adapter and issues the existing tenant sign-in link', async t => {
  publisherEnvironment(t);
  const requestFirstPublisher = t.mock.fn(async () => Response.json({ email: owner }));
  mockMountedHelper(t, './publisher.cjs', { requestFirstPublisher });
  const send = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).pathname, '/identitytoolkit.googleapis.com/v1/accounts:sendOobCode');
    assert.equal(options.redirect, 'error');
    assert.deepEqual(JSON.parse(options.body), {
      email: owner, requestType: 'EMAIL_SIGNIN', continueUrl: origin + '/setup', canHandleCodeInApp: true, tenantId: tenant,
    });
    return Response.json({});
  });
  await sendPublisherLink('other@example.invalid', origin);
  assert.equal(send.mock.callCount(), 0);
  await sendPublisherLink(owner, origin);
  assert.equal(requestFirstPublisher.mock.callCount(), 2);
  assert.equal(send.mock.callCount(), 1);
});

test('published setup rejects absent or obsolete modes, untrusted origins and unsupported URLs', async t => {
  publisherEnvironment(t);
  const requestFirstPublisher = t.mock.fn(async () => Response.json({ email: owner }));
  const requestPreviewOwner = t.mock.fn(async () => owner);
  process.env.NEANDER_PREVIEW_ACCOUNT_LINK_HELPER = previewHelper;
  const nativeRequire = Module.prototype.require;
  t.mock.method(Module.prototype, 'require', function (name) {
    if (this.filename !== '/run/secrets/package.json') return nativeRequire.call(this, name);
    return { requestFirstPublisher, requestPreviewOwner };
  });
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected direct request'));

  delete process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL;
  await assert.rejects(sendPublisherLink(owner, origin), { status: 503 });
  process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL = runtime + '/cloud/auth/first-publisher';
  delete process.env.NEANDER_AUTH_CREDENTIAL_MODE;
  await assert.rejects(sendPublisherLink(owner, origin), { status: 503 });
  for (const mode of ['google-id-token', 'unsupported']) {
    process.env.NEANDER_AUTH_CREDENTIAL_MODE = mode;
    await assert.rejects(sendPublisherLink(owner, origin), { status: 503 });
  }
  process.env.NEANDER_AUTH_CREDENTIAL_MODE = 'app-pass';
  for (const address of [
    'https://different.example.invalid/cloud/auth/first-publisher',
    runtime + '/cloud/auth/account-link',
    runtime + '/cloud/auth/first-publisher?unexpected=true',
    'http://127.0.0.1:9099/cloud/auth/first-publisher',
  ]) {
    process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL = address;
    await assert.rejects(sendPublisherLink(owner, origin), { status: 503 });
  }
  process.env.NEANDER_PUBLISHED_RUNTIME_URL = 'http://127.0.0.1:9099';
  process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL = 'http://127.0.0.1:9099/cloud/auth/first-publisher';
  await assert.rejects(sendPublisherLink(owner, origin), { status: 503 });
  assert.equal(requestFirstPublisher.mock.callCount(), 0);
  assert.equal(requestPreviewOwner.mock.callCount(), 0);
  assert.equal(fetch.mock.callCount(), 0);
});

test('adapter failures and unverified publisher responses stop before Firebase', async t => {
  publisherEnvironment(t);
  let lookup = async () => { throw new Error('Adapter unavailable'); };
  mockMountedHelper(t, './publisher.cjs', { requestFirstPublisher: () => lookup() });
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected direct request'));
  await assert.rejects(sendPublisherLink(owner, origin), { status: 503 });
  for (const [response, status] of [
    [new Response(null, { status: 409 }), 409],
    [new Response(null, { status: 503 }), 503],
    [new Response('invalid JSON'), 503],
    [Response.json({ email: '' }), 503],
  ]) {
    lookup = async () => response;
    await assert.rejects(verifyPublisher(owner, 'synthetic-code'), { status });
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('Preview setup requires the mounted owner and a verified sign-in in the configured tenant', async t => {
  publisherEnvironment(t);
  delete process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL;
  delete process.env.NEANDER_AUTH_CREDENTIAL_MODE;
  process.env.NEANDER_PREVIEW_ACCOUNT_LINK_HELPER = previewHelper;
  let previewOwner = null;
  mockMountedHelper(t, previewHelper, { requestPreviewOwner: async () => previewOwner });
  const request = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).hostname, '127.0.0.1');
    assert.equal(JSON.parse(options.body).tenantId, tenant);
    return Response.json({ idToken: 'synthetic-firebase-result' });
  });

  await assert.rejects(verifyPublisher(owner, 'synthetic-code'), { status: 403 });
  previewOwner = owner;
  await assert.rejects(verifyPublisher('other@example.invalid', 'synthetic-code'), { status: 403 });
  assert.equal(request.mock.callCount(), 0);
  await sendPublisherLink(owner, origin);

  const tenantAuth = getAuth(getApp('resolve')).tenantManager().authForTenant(tenant);
  let identity = { email: owner, email_verified: true, firebase: { tenant } };
  t.mock.method(tenantAuth, 'verifyIdToken', async (value, checkRevoked) => {
    assert.equal(value, 'synthetic-firebase-result');
    assert.equal(checkRevoked, true);
    return identity;
  });
  await verifyPublisher(owner, 'synthetic-code');
  for (const rejectedIdentity of [
    { ...identity, email: 'other@example.invalid' },
    { ...identity, email_verified: false },
    { ...identity, firebase: { tenant: 'other-tenant' } },
  ]) {
    identity = rejectedIdentity;
    await assert.rejects(verifyPublisher(owner, 'synthetic-code'), { status: 403 });
  }
});
