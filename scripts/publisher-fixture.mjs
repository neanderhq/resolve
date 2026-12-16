import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';

export async function startPublisherFixture(beforeReply) {
  let email = '';
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/cloud/auth/first-publisher') {
      response.writeHead(404).end();
      return;
    }
    await beforeReply?.();
    response.writeHead(email ? 200 : 409, { 'Content-Type': 'application/json' }).end(JSON.stringify({ email }));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const hostname = '127.0.0.1';
  return {
    url: `http://${hostname}:${server.address().port}/cloud/auth/first-publisher`,
    setEmail: (value) => { email = value; },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

export async function readPublisherLink(email, previousCode) {
  const [host, project, tenant] = ['FIREBASE_AUTH_EMULATOR_HOST', 'NEANDER_AUTH_PROJECT_ID', 'NEANDER_AUTH_TENANT_ID']
    .map((key) => process.env[key]);
  assert.match(host ?? '', /^127\.0\.0\.1:\d+$/);
  assert.match(project ?? '', /^demo-resolve-/);
  assert.ok(tenant);
  const response = await fetch(`http://${host}/emulator/v1/projects/${project}/tenants/${tenant}/oobCodes`);
  assert.ok(response.ok);
  const { oobCodes } = await response.json();
  return oobCodes.findLast((link) => link.email === email && link.requestType === 'EMAIL_SIGNIN' && link.oobCode !== previousCode);
}
