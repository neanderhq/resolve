import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { freePort, waitReady } from './test-server.mjs';
import { database } from '../lib/db.ts';
import { digest } from '../lib/security.ts';

// The mail fixture runs on the web container's loopback interface. No schedule
// or live provider is configured, and the fixture never logs reset links.
const mailFixture = `
  const { createServer } = require('node:http');
  const messages = [];
  createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/v1/send' && req.headers.authorization) {
      let body = '';
      for await (const chunk of req) body += chunk;
      messages.push(JSON.parse(body));
      res.end(JSON.stringify({ status: 'accepted', provider_message_id: 'synthetic-receipt' }));
    } else if (req.method === 'GET' && req.url === '/messages') {
      res.end(JSON.stringify(messages));
    } else {
      res.writeHead(404).end();
    }
  }).listen(8091, '127.0.0.1');
`;

export async function verifyAuthCapacity({ image, network, name, databaseUrl, fixture }) {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const sourceHeader = 'x-resolve-test-client-ip';
  const blocked = '192.0.2.10', independent = '192.0.2.20';
  const recipient = fixture.users.otherAdmin;
  const target = fixture.users.otherCustomer;
  const accountKey = `login:${target.workspace}:${target.email}`;
  const recipientKey = `recovery:${recipient.workspace}:${recipient.email}`;
  const tenantKey = `recovery:eligible:${recipient.tenant}`;
  const legacyShared = ['login:global', 'recovery:global', 'reset:global'];
  const db = database();
  const seed = (key, count) => db.query(`INSERT INTO rate_limits(key,count,resets_at)
    VALUES($1,$2,now()+interval '15 minutes')
    ON CONFLICT(key) DO UPDATE SET count=EXCLUDED.count,resets_at=EXCLUDED.resets_at`, [digest(key), count]);
  const count = async key => (await db.query('SELECT count FROM rate_limits WHERE key=$1', [digest(key)])).rows[0]?.count ?? 0;
  const exec = (...args) => execFileSync('docker', ['exec', name, 'node', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const post = (op, input, source = independent) => fetch(`${origin}/api/actions/${op}`, {
    method: 'POST', headers: { origin, [sourceHeader]: source }, body: new URLSearchParams(input),
    signal: AbortSignal.timeout(20_000),
  });
  const login = { workspace: recipient.workspace, email: recipient.email, password: fixture.password };
  const recover = { workspace: recipient.workspace, email: recipient.email };
  execFileSync('docker', ['run', '--detach', '--name', name, '--network', network, '--publish', `127.0.0.1:${port}:8080`,
    '-e', `DATABASE_URL=${databaseUrl}`, '-e', `APP_ORIGIN=${origin}`, '-e', `RESOLVE_TRUSTED_CLIENT_IP_HEADER=${sourceHeader}`,
    '-e', 'RESOLVE_ISOLATED_TEST=1', '-e', 'NEANDER_EMAIL_API_URL=http://127.0.0.1:8091', '-e', 'AWS_REGION=us-east-1',
    '-e', 'AWS_ACCESS_KEY_ID=synthetic-fixture', '-e', 'AWS_SECRET_ACCESS_KEY=synthetic-fixture',
    '-e', 'RESOLVE_AUTOMATION_KEY=synthetic-isolated-test-key-only', image], { stdio: 'pipe' });
  try {
    await waitReady(origin);
    execFileSync('docker', ['exec', '--detach', name, 'node', '-e', mailFixture], { stdio: 'pipe' });
    exec('-e', `(async () => {
      for (let attempt = 0; attempt < 50; attempt++) {
        try { if ((await fetch('http://127.0.0.1:8091/messages')).ok) return; } catch {}
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      process.exitCode = 1;
    })().catch(() => { process.exitCode = 1; });`);
    const messages = () => JSON.parse(exec('-e', `fetch('http://127.0.0.1:8091/messages')
      .then(response => response.text()).then(body => process.stdout.write(body));`));

    for (const key of legacyShared) await seed(key, 500);
    await seed(`login:source:${blocked}`, 25);
    await seed(`recovery:source:${blocked}`, 10);
    await seed(`reset:source:${blocked}`, 10);
    await seed(accountKey, 10);
    await seed(tenantKey, 100);
    const verifiedBefore = await count('login:verified');
    const loginKey = `login:${recipient.workspace}:${recipient.email}`;
    const loginBefore = await count(loginKey);
    const recipientBefore = await count(recipientKey);
    assert.equal((await post('login', login, '192.0.2.10, 192.0.2.20')).status, 503);
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.equal((await post('login', login, '::ffff:192.0.2.10')).status, 429);
      assert.equal((await post('recover', recover, blocked)).status, 429);
    }
    assert.equal(await count('login:verified'), verifiedBefore);
    assert.equal(await count(loginKey), loginBefore);
    assert.equal(await count(recipientKey), recipientBefore);
    assert.equal(await count(tenantKey), 100);
    assert.equal(messages().length, 0);

    const [limited, valid] = await Promise.all([
      post('login', { workspace: target.workspace, email: target.email, password: fixture.password }, '192.0.2.30'),
      post('login', login),
    ]);
    assert.equal(limited.status, 401);
    assert.equal(await count(accountKey), 10);
    assert.equal(valid.status, 200);
    assert.ok(valid.headers.get('set-cookie')?.startsWith('resolve_session='));

    assert.equal((await post('recover', recover)).status, 200);
    assert.equal(messages().length, 0);
    assert.equal(await count(recipientKey), recipientBefore, 'Tenant denial rolls back the recipient charge');
    await db.query('DELETE FROM rate_limits WHERE key=$1', [digest(tenantKey)]);
    assert.equal((await post('recover', recover)).status, 200);
    const delivered = messages();
    assert.equal(delivered.length, 1, 'Recovery reached the provider without scheduled checks');
    assert.equal(delivered[0].to, recipient.email);
    const token = delivered[0].text.match(/#token=([a-f0-9]{64})/)?.[1];
    assert.ok(token);
    const reset = { token, password: fixture.password };
    const resetKey = `reset:${digest(token)}`;
    for (let attempt = 0; attempt < 2; attempt++) assert.equal((await post('reset', reset, blocked)).status, 429);
    assert.equal(await count(resetKey), 0);
    assert.equal((await post('reset', reset)).status, 200);
    assert.equal((await post('reset', reset)).status, 400);
    for (const key of legacyShared) assert.equal(await count(key), 500);
    console.log('PASS: built-image auth actions preserved independent login, recovery delivery and reset under quota contention.');
  } finally {
    execFileSync('docker', ['rm', '--force', '--volumes', name], { stdio: 'pipe' });
  }
}
