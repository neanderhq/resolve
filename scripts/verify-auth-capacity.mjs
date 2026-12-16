import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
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

async function blockedQuotaChecks(db, pid) {
  const blocked = await db.query(`SELECT 1 FROM pg_stat_activity
    WHERE query LIKE 'INSERT INTO rate_limits%' AND $1::int=ANY(pg_blocking_pids(pid))`, [pid]);
  return blocked.rowCount;
}

async function waitForQuotaChecks(db, pid, expected, message) {
  const deadline = Date.now() + 5_000;
  while (await blockedQuotaChecks(db, pid) < expected) {
    assert.ok(Date.now() < deadline, message);
    await delay(20);
  }
}

async function verifyRecoveryAdmission({ db, post, seed, recover }) {
  const sources = ['192.0.2.50', '192.0.2.51', '192.0.2.52'];
  const keys = sources.map(source => `recovery:source:${source}`);
  for (const key of keys) await seed(key, 9);
  const controller = await db.connect();
  const denials = [];
  try {
    await controller.query('BEGIN');
    const { rows: [{ pid }] } = await controller.query('SELECT pg_backend_pid() AS pid');
    // Model source counters reaching their limit while the independent recovery uses its own quota.
    await controller.query('UPDATE rate_limits SET count=10 WHERE key=ANY($1::text[])', [keys.map(digest)]);
    for (const source of sources) {
      const response = post('recover', recover, source);
      void response.catch(() => {});
      denials.push(response);
    }
    await waitForQuotaChecks(db, pid, sources.length, 'Source quota checks reached their held counters');
    assert.equal((await post('recover', recover)).status, 200);
    assert.equal(await blockedQuotaChecks(db, pid), sources.length, 'Independent recovery finished while source checks were still pending');
    await controller.query('COMMIT');
  } catch (error) {
    await controller.query('ROLLBACK');
    throw error;
  } finally {
    controller.release();
    await Promise.allSettled(denials);
  }
  for (const denial of await Promise.all(denials)) assert.equal(denial.status, 429);
}

async function verifyLoginOverload({ db, post, seed, count, fixture }) {
  const people = [fixture.users.otherAgent, fixture.users.outsideAgent, fixture.users.otherManager];
  const accounts = people.map(({ workspace, email }) => `login:${workspace}:${email}`);
  for (const account of accounts) await seed(account, 0);
  const inputs = people.map(({ workspace, email }) => ({ workspace, email, password: fixture.password }));
  const sources = ['192.0.2.40', '192.0.2.41', '192.0.2.42'];
  const responses = [];
  const login = index => {
    const response = post('login', inputs[index], sources[index]);
    responses.push(response);
    // The first request can settle while the test is still observing its lock.
    void response.catch(() => {});
    return response;
  };
  const controller = await db.connect();
  let overloaded;
  try {
    // Hold a synthetic account's charge after admission, without timing a password hash.
    await controller.query('BEGIN');
    const { rows: [{ pid }] } = await controller.query('SELECT pg_backend_pid() AS pid');
    await controller.query('SELECT 1 FROM rate_limits WHERE key=$1 FOR UPDATE', [digest(accounts[0])]);
    login(0);
    await waitForQuotaChecks(db, pid, 1, 'First login reached its account charge with the verifier reserved');

    // Either client can get the wait slot. The other must get a retry response before the lock opens.
    const contender = index => login(index).then(response => ({ index, response }));
    const firstResult = await Promise.race([contender(1), contender(2)]);
    overloaded = firstResult.index;
    assert.equal(firstResult.response.status, 429);
    assert.equal(firstResult.response.headers.get('set-cookie'), null);
    assert.equal((await post('login', { ...inputs[0], email: 'unknown@example.invalid' }, '192.0.2.43')).status, 429);
    assert.equal(await count(accounts[overloaded]), 0, 'A capacity denial does not charge the account');
  } finally {
    try {
      await controller.query('ROLLBACK');
    } finally {
      controller.release();
      await Promise.allSettled(responses);
    }
  }

  const completed = await Promise.all(responses);
  for (const [index, response] of completed.entries()) {
    if (index === overloaded) continue;
    assert.equal(response.status, 200);
    assert.ok(response.headers.get('set-cookie')?.startsWith('resolve_session='));
  }
  const retry = await post('login', inputs[overloaded], sources[overloaded]);
  assert.equal(retry.status, 200);
  assert.ok(retry.headers.get('set-cookie')?.startsWith('resolve_session='));
  console.log('PASS: built-image login returns a retryable response at verifier capacity and signs in after capacity opens.');
}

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
    await seed(tenantKey, 0);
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
    assert.equal(await count(tenantKey), 0);
    assert.equal(messages().length, 0);

    const [limited, valid] = await Promise.all([
      post('login', { workspace: target.workspace, email: target.email, password: fixture.password }, '192.0.2.30'),
      post('login', login),
    ]);
    assert.equal(limited.status, 401);
    assert.equal(await count(accountKey), 10);
    assert.equal(valid.status, 200);
    assert.ok(valid.headers.get('set-cookie')?.startsWith('resolve_session='));

    await seed(tenantKey, 100);
    assert.equal((await post('recover', recover)).status, 200);
    assert.equal(messages().length, 0);
    assert.equal(await count(recipientKey), recipientBefore, 'Tenant denial rolls back the recipient charge');
    await db.query('DELETE FROM rate_limits WHERE key=$1', [digest(tenantKey)]);
    await verifyRecoveryAdmission({ db, post, seed, recover });
    const delivered = messages();
    assert.equal(delivered.length, 1, 'Recovery reached the provider without scheduled checks');
    assert.equal(delivered[0].to, recipient.email);
    assert.equal(await count(recipientKey), recipientBefore + 1);
    assert.equal(await count(tenantKey), 1);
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
    console.log('PASS: built-image recovery completed while other source-quota denials were pending.');
    await verifyLoginOverload({ db, post, seed, count, fixture });
  } finally {
    execFileSync('docker', ['rm', '--force', '--volumes', name], { stdio: 'pipe' });
  }
}
