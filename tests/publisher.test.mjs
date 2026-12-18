import assert from 'node:assert/strict';
import Module from 'node:module';
import { test } from 'node:test';
import { GoogleAuth } from 'google-auth-library';
import { sendPublisherLink } from '../lib/publisher.ts';

test('shared first-publisher lookup authorizes sending the setup link through the runtime adapter', async (t) => {
  const originalEnv = process.env;
  const origin = 'https://runtime.example.test';
  const email = 'owner@example.test';
  process.env = {
    ...originalEnv,
    NEANDER_AUTH_CREDENTIAL_MODE: 'app-pass',
    NEANDER_AUTH_FIRST_PUBLISHER_URL: origin + '/cloud/auth/first-publisher',
    NEANDER_PUBLISHED_RUNTIME_URL: origin + ':443',
    NEANDER_AUTH_PROJECT_ID: 'demo-resolve-app-pass',
    NEANDER_AUTH_TENANT_ID: 'test-tenant',
    NEANDER_AUTH_API_KEY: 'resolve-fixture-key',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  };
  t.after(() => { process.env = originalEnv; });

  const requestFirstPublisher = t.mock.fn(async () => Response.json({ email }));
  const originalRequire = Module.prototype.require;
  t.mock.method(Module.prototype, 'require', function (name) {
    if (this.filename === '/run/secrets/package.json' && name === './publisher.cjs') {
      return { requestFirstPublisher };
    }
    return originalRequire.call(this, name);
  });
  const nativeCredentials = t.mock.method(GoogleAuth.prototype, 'getIdTokenClient', () => {
    assert.fail('Shared publisher lookup must not request a Google identity token');
  });
  const providerRequest = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(new URL(url).pathname, '/identitytoolkit.googleapis.com/v1/accounts:sendOobCode');
    const body = JSON.parse(options.body);
    assert.equal(body.email, email);
    assert.equal(body.tenantId, 'test-tenant');
    return Response.json({});
  });

  await sendPublisherLink(email, 'https://resolve.example.test');

  process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL = 'https://other.example.test/cloud/auth/first-publisher';
  await assert.rejects(sendPublisherLink(email, 'https://resolve.example.test'), { status: 503 });
  process.env.NEANDER_PUBLISHED_RUNTIME_URL = 'http://127.0.0.1:8042';
  process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL = 'http://127.0.0.1:8042/cloud/auth/first-publisher';
  await assert.rejects(sendPublisherLink(email, 'https://resolve.example.test'), { status: 503 });

  assert.equal(requestFirstPublisher.mock.callCount(), 1);
  assert.equal(nativeCredentials.mock.callCount(), 0);
  assert.equal(providerRequest.mock.callCount(), 1);
});

const email = 'owner@example.test';

function publisherEnvironment(t, overrides) {
  const originalEnv = process.env;
  process.env = {
    ...originalEnv,
    NEANDER_AUTH_FIRST_PUBLISHER_URL: 'https://runtime.example.test/cloud/auth/first-publisher',
    NEANDER_PUBLISHED_RUNTIME_URL: 'https://runtime.example.test',
    NEANDER_AUTH_PROJECT_ID: 'demo-resolve-app-pass',
    NEANDER_AUTH_TENANT_ID: 'test-tenant',
    NEANDER_AUTH_API_KEY: 'resolve-fixture-key',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    ...overrides,
  };
  for (const [name, value] of Object.entries(overrides)) if (value === undefined) delete process.env[name];
  t.after(() => { process.env = originalEnv; });
}

function mockAdapter(t, requestFirstPublisher) {
  const originalRequire = Module.prototype.require;
  t.mock.method(Module.prototype, 'require', function (name) {
    if (this.filename === '/run/secrets/package.json' && name === './publisher.cjs') return { requestFirstPublisher };
    return originalRequire.call(this, name);
  });
}

test('an unknown credential mode is refused before any credential or request', async (t) => {
  publisherEnvironment(t, { NEANDER_AUTH_CREDENTIAL_MODE: 'service-account-key' });
  const requestFirstPublisher = t.mock.fn(async () => Response.json({ email }));
  mockAdapter(t, requestFirstPublisher);
  const nativeCredentials = t.mock.method(GoogleAuth.prototype, 'getIdTokenClient', () => {
    assert.fail('An unknown mode must not request a Google identity token');
  });
  const directFetch = t.mock.method(globalThis, 'fetch', () => assert.fail('An unknown mode must not make a request'));

  await assert.rejects(sendPublisherLink(email, 'https://resolve.example.test'), { status: 503 });
  assert.equal(requestFirstPublisher.mock.callCount(), 0);
  assert.equal(nativeCredentials.mock.callCount(), 0);
  assert.equal(directFetch.mock.callCount(), 0);
});

test('an app-pass adapter failure does not fall back to native credentials', async (t) => {
  publisherEnvironment(t, { NEANDER_AUTH_CREDENTIAL_MODE: 'app-pass' });
  const nativeCredentials = t.mock.method(GoogleAuth.prototype, 'getIdTokenClient', () => {
    assert.fail('A failed app pass must not fall back to a Google identity token');
  });
  const directFetch = t.mock.method(globalThis, 'fetch', () => assert.fail('A failed app pass must not make a request'));

  for (const failure of [
    async () => { throw new Error('adapter unavailable'); },
    async () => new Response('unavailable', { status: 503 }),
    async () => new Response('not json', { status: 200 }),
    async () => Response.json({ email: '' }),
  ]) {
    const requestFirstPublisher = t.mock.fn(failure);
    mockAdapter(t, requestFirstPublisher);
    await assert.rejects(sendPublisherLink(email, 'https://resolve.example.test'), { status: 503 });
    assert.equal(requestFirstPublisher.mock.callCount(), 1);
    Module.prototype.require.mock.restore();
  }
  mockAdapter(t, t.mock.fn(async () => new Response(null, { status: 409 })));
  await assert.rejects(sendPublisherLink(email, 'https://resolve.example.test'), { status: 409 });
  assert.equal(nativeCredentials.mock.callCount(), 0);
  assert.equal(directFetch.mock.callCount(), 0);
});

for (const [label, mode] of [['explicit google-id-token mode', 'google-id-token'], ['the absent legacy binding', undefined]]) {
  test(`${label} keeps the native ID-token request`, async (t) => {
    publisherEnvironment(t, { NEANDER_AUTH_CREDENTIAL_MODE: mode });
    const requestFirstPublisher = t.mock.fn(async () => assert.fail('The native path must not use the runtime adapter'));
    mockAdapter(t, requestFirstPublisher);
    const fetchIdToken = t.mock.fn(async () => 'native-id-token');
    const tokenClient = t.mock.method(GoogleAuth.prototype, 'getIdTokenClient', async () => ({ idTokenProvider: { fetchIdToken } }));
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
      requests.push(new URL(url).pathname);
      if (String(url) === 'https://runtime.example.test/cloud/auth/first-publisher') {
        assert.equal(options.method, 'POST');
        assert.equal(options.headers.authorization, 'Bearer native-id-token');
        assert.equal(options.redirect, 'error');
        return Response.json({ email });
      }
      assert.equal(new URL(url).pathname, '/identitytoolkit.googleapis.com/v1/accounts:sendOobCode');
      return Response.json({});
    });

    await sendPublisherLink(email, 'https://resolve.example.test');
    assert.deepEqual(requests, ['/cloud/auth/first-publisher', '/identitytoolkit.googleapis.com/v1/accounts:sendOobCode']);
    assert.equal(tokenClient.mock.callCount(), 1);
    assert.equal(fetchIdToken.mock.callCount(), 1);
    assert.equal(requestFirstPublisher.mock.callCount(), 0);
  });
}
