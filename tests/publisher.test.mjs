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
