import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import crypto, { createHash, randomUUID } from 'node:crypto';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { readFile } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';
import { migrate } from '../scripts/migrate.mjs';
import { fixtures, requireIsolatedDatabase } from '../scripts/fixtures.mjs';
import { database, transaction, closeDatabase } from '../lib/db.ts';
import { signIn, signOut, requestRecovery, resetPassword, bootstrap, rateLimit, RECOVERY_TOKEN_PREFIX } from '../lib/auth.ts';
import { digest, hashPassword, token, trustedAuthSource, verifyPassword } from '../lib/security.ts';
import { workspaceData, ticketData, directory, issueInvitation } from '../lib/resolve.ts';
import { mutate } from './ticket-actions.mjs';
import { startAuthEmulator } from '../scripts/test-native-auth.mjs';
import { startPublisherFixture, readPublisherLink } from '../scripts/publisher-fixture.mjs';
import { lifecycleCases } from './lifecycle-cases.mjs';
import { permissionCases } from './permission-cases.mjs';
import { mailCases } from './mail-cases.mjs';
import { workspaceCases } from './workspace-cases.mjs';
import { collaborationCases, draftRecoveryCases, mergeCases } from './collaboration-cases.mjs';

let fixture, sessions = {}, ticket;
const rejected = (promise, status) => assert.rejects(promise, error => error.status === status);
const login = key => signIn({ ...fixture.users[key], password: fixture.password });
const ticketInput = { subject: 'Synthetic onboarding question', body: 'Please help us configure our support workflow.', priority: 'normal' };
before(async () => {
  requireIsolatedDatabase();
  const originalUrl = process.env.DATABASE_URL;
  await database().query('CREATE SCHEMA bootstrap_synthetic');
  await closeDatabase();
  const bootstrapUrl = new URL(originalUrl); bootstrapUrl.searchParams.set('options', '-csearch_path=bootstrap_synthetic');
  process.env.DATABASE_URL = bootstrapUrl.href;
  try {
    const originalMigration = await readFile(new URL('../migrations/001_phase_one.sql', import.meta.url), 'utf8');
    await database().query(originalMigration);
    await database().query('CREATE TABLE resolve_migrations(name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
    await database().query('INSERT INTO resolve_migrations(name,checksum) VALUES($1,$2)', ['001_phase_one.sql', createHash('sha256').update(originalMigration).digest('hex')]);
    const secret = '  Synthetic bootstrap password  ';
    await bootstrap({ workspace: 'first-business', business: 'First synthetic business', name: 'First Admin', email: 'first@example.invalid', password: secret });
    const legacyAdmin = (await database().query('SELECT * FROM users')).rows[0];
    const legacyCustomer = randomUUID(), legacyAgent = randomUUID(), legacyOrg = randomUUID(), legacyGroup = randomUUID(), legacyTicket = randomUUID();
    await database().query('INSERT INTO organizations(id,tenant_id,name) VALUES($1,$2,$3)', [legacyOrg, legacyAdmin.tenant_id, 'Legacy synthetic organization']);
    await database().query(`INSERT INTO users(id,tenant_id,name,email,role,organization_id,password_hash) VALUES($1,$3,'Legacy customer','legacy-customer@example.invalid','customer',$4,$5),($2,$3,'Legacy agent','legacy-agent@example.invalid','agent',NULL,$5)`, [legacyCustomer, legacyAgent, legacyAdmin.tenant_id, legacyOrg, legacyAdmin.password_hash]);
    await database().query('INSERT INTO groups(id,tenant_id,name) VALUES($1,$2,$3)', [legacyGroup, legacyAdmin.tenant_id, 'Legacy synthetic group']);
    await database().query('INSERT INTO group_members(tenant_id,group_id,user_id) VALUES($1,$2,$3)', [legacyAdmin.tenant_id, legacyGroup, legacyAgent]);
    await database().query('INSERT INTO tickets(id,tenant_id,requester_id,organization_id,group_id,assignee_id,subject) VALUES($1,$2,$3,$4,$5,$6,$7)', [legacyTicket, legacyAdmin.tenant_id, legacyCustomer, legacyOrg, legacyGroup, legacyAgent, 'Legacy synthetic conversation']);
    await database().query('INSERT INTO messages(id,tenant_id,ticket_id,author_id,body,private) VALUES($1,$2,$3,$4,$5,true)', [randomUUID(), legacyAdmin.tenant_id, legacyTicket, legacyAgent, 'Legacy synthetic private note']);
    const legacySession = await signIn({ workspace: 'first-business', email: 'legacy-agent@example.invalid', password: secret });
    const preservedTables = ['businesses', 'users', 'organizations', 'groups', 'group_members', 'tickets', 'messages', 'sessions', 'recovery_tokens'];
    const preserved = {};
    for (const table of preservedTables) preserved[table] = (await database().query(`SELECT * FROM ${table} ORDER BY to_jsonb(${table})::text`)).rows;
    await migrate(); await migrate();
    for (const table of preservedTables) {
      const records = (await database().query(`SELECT * FROM ${table} ORDER BY to_jsonb(${table})::text`)).rows;
      assert.deepEqual(records.map(record => Object.fromEntries(Object.keys(preserved[table][0] || record).map(key => [key, record[key]]))), preserved[table]);
    }
    assert.equal((await database().query('SELECT count(*)::int count FROM ticket_user_grants')).rows[0].count, 0);
    assert.equal((await database().query('SELECT count(*)::int count FROM ticket_organization_grants')).rows[0].count, 0);
    assert.equal((await ticketData(legacySession, legacyTicket)).ticket.id, legacyTicket);
    const session = await signIn({ workspace: 'first-business', email: 'first@example.invalid', password: secret });
    assert.equal((await workspaceData(session)).user.role, 'admin');
    await rejected(signIn({ workspace: 'first-business', email: 'first@example.invalid', password: secret.trim() }), 401);
  } finally { await closeDatabase(); process.env.DATABASE_URL = originalUrl; }
  await migrate(); fixture = await fixtures();
  for (const key of Object.keys(fixture.users)) sessions[key] = await login(key);
});
after(closeDatabase);

test('real Postgres migrations are repeatable and bootstrap refuses to replace existing accounts', async () => {
  await migrate();
  assert.equal((await database().query('SELECT count(*)::int count FROM users')).rows[0].count, Object.keys(fixture.users).length);
  await rejected(bootstrap({ workspace: 'replacement', business: 'Not permitted', name: 'No', email: 'no@example.invalid', password: fixture.password }), 409);
  assert.equal((await database().query('SELECT count(*)::int count FROM users')).rows[0].count, Object.keys(fixture.users).length);
});
test('first-admin bootstrap creates a genuine administrator in its isolated schema with no credential bypass', async () => {
  const result = await database().query("SELECT role,password_hash FROM bootstrap_synthetic.users WHERE email='first@example.invalid'");
  assert.equal(result.rows[0].role, 'admin'); assert.match(result.rows[0].password_hash, /^scrypt-v1\$/);
});
test('sign-in checks workspace and password, persists only a token hash, and allows identical emails in different businesses', async () => {
  await rejected(signIn({ ...fixture.users.customer, password: 'wrong-password-value' }), 401);
  await rejected(signIn({ ...fixture.users.customer, workspace: 'unknown-workspace', password: fixture.password }), 401);
  await database().query('UPDATE users SET email=$1 WHERE id=$2', [fixture.users.customer.email, fixture.users.otherCustomer.id]);
  const other = await signIn({ workspace: 'synthetic-harbor', email: fixture.users.customer.email, password: fixture.password });
  assert.equal((await workspaceData(other)).user.tenant_id, fixture.businesses.harbor);
  const result = await database().query('SELECT token_hash FROM sessions WHERE token_hash=$1', [digest(sessions.customer)]);
  assert.equal(result.rowCount, 1); assert.notEqual(result.rows[0].token_hash, sessions.customer);
  assert.equal('password_hash' in (await workspaceData(sessions.admin)).user, false);
});
test('customer intake derives tenant, requester and organization on the server; separate organizations and businesses are isolated', async () => {
  ticket = (await mutate(sessions.customer, 'create-ticket', { ...ticketInput, tenant_id: fixture.businesses.harbor, requester_id: fixture.users.otherCustomer.id, organization_id: fixture.orgs.beacon })).split('/').pop();
  const data = await ticketData(sessions.customer, ticket);
  assert.equal(data.ticket.requester_id, fixture.users.customer.id); assert.equal(data.ticket.organization_id, fixture.orgs.atlas);
  await rejected(ticketData(sessions.colleague, ticket), 404);
  for (const key of ['colleague', 'otherOrg', 'otherAdmin', 'otherAgent', 'otherCustomer', 'individual', 'agent', 'manager', 'outsideAgent', 'outsideManager', 'otherManager']) {
    await rejected(ticketData(sessions[key], ticket), 404);
    await rejected(mutate(sessions[key], 'reply', { ticket_id: ticket, body: 'forbidden' }), 404);
    await rejected(mutate(sessions[key], 'status', { ticket_id: ticket, status: 'resolved' }), 404);
    assert.equal((await workspaceData(sessions[key], 'all')).tickets.length, 0);
  }
  await mutate(sessions.admin, 'assign', { ticket_id: ticket, group_id: fixture.groups.cedar, priority: 'normal' });
  await mutate(sessions.admin, 'ticket-grant', { ticket_id: ticket, kind: 'organization', target_id: fixture.orgs.atlas });
  assert.equal((await workspaceData(sessions.agent)).tickets[0].id, ticket);
});
test('individual customers do not share tickets just because both have no organization', async () => {
  const id = (await mutate(sessions.individual, 'create-ticket', ticketInput)).split('/').pop();
  await rejected(ticketData(sessions.individualTwo, id), 404);
  assert.equal((await ticketData(sessions.individual, id)).ticket.organization_id, null);
});
test('public replies and private notes persist, and private notes never enter any customer response', async () => {
  await mutate(sessions.agent, 'reply', { ticket_id: ticket, body: 'A public answer.' });
  await mutate(sessions.agent, 'note', { ticket_id: ticket, body: 'STAFF ONLY synthetic private note' });
  await mutate(sessions.customer, 'reply', { ticket_id: ticket, body: '<script>alert("not executed")</script>' });
  for (const key of ['customer', 'colleague']) {
    const data = await ticketData(sessions[key], ticket);
    assert.equal(data.messages.length, 3); assert.ok(data.messages.every(message => !message.private));
    assert.ok(!JSON.stringify(data).includes('STAFF ONLY'));
    await rejected(mutate(sessions[key], 'note', { ticket_id: ticket, body: 'Cannot inject private notes' }), 403);
  }
  assert.equal((await ticketData(sessions.admin, ticket)).messages.filter(message => message.private).length, 1);
});
test('assignment enforces staff and same-business group membership; queues and resolve/reopen use persisted state', async () => {
  await rejected(mutate(sessions.customer, 'assign', { ticket_id: ticket }), 403);
  await rejected(mutate(sessions.agent, 'assign', { ticket_id: ticket, group_id: fixture.groups.harbor, priority: 'normal' }), 400);
  await rejected(mutate(sessions.agent, 'assign', { ticket_id: ticket, group_id: fixture.groups.cedar, assignee_id: fixture.users.admin.id, priority: 'normal' }), 400);
  await rejected(mutate(sessions.agent, 'assign', { ticket_id: ticket, group_id: fixture.groups.cedar, assignee_id: fixture.users.otherAgent.id, priority: 'normal' }), 400);
  await mutate(sessions.agent, 'assign', { ticket_id: ticket, group_id: fixture.groups.cedar, assignee_id: fixture.users.agent.id, priority: 'high' });
  assert.equal((await workspaceData(sessions.agent, 'mine')).tickets[0].id, ticket);
  assert.equal((await workspaceData(sessions.agent, 'open', fixture.groups.cedar)).tickets[0].id, ticket);
  await rejected(workspaceData(sessions.agent, 'open', fixture.groups.harbor), 400);
  await rejected(workspaceData(sessions.customer, 'open', fixture.groups.cedar), 403);
  await mutate(sessions.agent, 'status', { ticket_id: ticket, status: 'resolved' });
  assert.equal((await workspaceData(sessions.agent, 'mine')).tickets.length, 0);
  assert.equal((await workspaceData(sessions.customer, 'resolved')).tickets[0].id, ticket);
  await mutate(sessions.customer, 'status', { ticket_id: ticket, status: 'open' });
  assert.equal((await ticketData(sessions.agent, ticket)).ticket.status, 'open');
  await rejected(mutate(sessions.agent, 'status', { ticket_id: ticket, status: 'deleted' }), 400);
});
test('role controls protect directories, staff creation, groups and cross-business references', async () => {
  await rejected(directory(sessions.customer), 403);
  for (const operation of ['organization', 'group', 'contact', 'membership', 'update-contact', 'deactivate-contact']) await rejected(mutate(sessions.customer, operation, {}), 403);
  await rejected(mutate(sessions.agent, 'group', { name: 'Forbidden' }), 403);
  await rejected(mutate(sessions.agent, 'contact', { role: 'admin' }), 403);
  await rejected(mutate(sessions.agent, 'contact', { role: 'customer', password: fixture.password }), 403);
  await rejected(mutate(sessions.agent, 'update-contact', { id: fixture.users.admin.id, name: 'Forbidden' }), 403);
  await rejected(mutate(sessions.agent, 'contact', { name: 'Foreign', email: 'foreign@example.invalid', organization_id: fixture.orgs.harbor }), 403);
  await rejected(mutate(sessions.admin, 'update-contact', { id: fixture.users.otherCustomer.id, name: 'Foreign' }), 404);
  await rejected(mutate(sessions.admin, 'organization', { id: fixture.orgs.harbor, name: 'Foreign' }), 404);
  await rejected(mutate(sessions.admin, 'membership', { group_id: fixture.groups.cedar, user_id: fixture.users.otherAgent.id }), 400);
  await mutate(sessions.admin, 'organization', { name: 'New synthetic organization' });
  await mutate(sessions.admin, 'contact', { name: 'New synthetic contact', email: 'new@example.invalid', organization_id: fixture.orgs.beacon });
  await mutate(sessions.admin, 'group', { name: 'Synthetic escalation' });
  const data = await directory(sessions.admin);
  assert.ok(data.organizations.some(org => org.name === 'New synthetic organization'));
  assert.ok(data.contacts.some(person => person.email === 'new@example.invalid'));
  assert.ok(data.groups.some(group => group.name === 'Synthetic escalation'));
  assert.ok(!JSON.stringify(data).includes('password_hash'));
  const escalation = data.groups.find(group => group.name === 'Synthetic escalation');
  await mutate(sessions.admin, 'group', { id: escalation.id, name: 'Renamed escalation' });
  await mutate(sessions.admin, 'membership', { group_id: escalation.id, user_id: fixture.users.agent.id });
  assert.ok((await directory(sessions.agent)).members.some(member => member.group_id === escalation.id && member.user_id === fixture.users.agent.id));
  await mutate(sessions.admin, 'membership', { group_id: escalation.id, user_id: fixture.users.agent.id, remove: 'yes' });
  assert.ok(!(await directory(sessions.agent)).members.some(member => member.group_id === escalation.id));
  await mutate(sessions.admin, 'update-contact', { id: fixture.users.colleague.id, name: 'Jordan Atlas', organization_id: fixture.orgs.beacon });
  await rejected(ticketData(sessions.colleague, ticket), 404);
  await mutate(sessions.admin, 'update-contact', { id: fixture.users.colleague.id, name: 'Jordan Atlas', organization_id: fixture.orgs.atlas });
  await rejected(mutate(sessions.admin, 'update-contact', { id: fixture.users.colleague.id, name: 'Jordan Atlas', organization_id: fixture.orgs.harbor }), 400);
  await mutate(sessions.admin, 'contact', { name: 'New Agent', email: 'new-agent@example.invalid', role: 'agent', password: fixture.password });
  const newSession = await signIn({ workspace: 'synthetic-cedar', email: 'new-agent@example.invalid', password: fixture.password });
  assert.equal((await workspaceData(newSession)).user.role, 'agent');
});
test('composite database constraints independently reject cross-business record links', async () => {
  await assert.rejects(database().query('INSERT INTO organizations(id,tenant_id,name) VALUES($1,$2,$3)', [randomUUID(), randomUUID(), 'invalid']), error => error.code === '23503');
  await assert.rejects(database().query('UPDATE tickets SET organization_id=$1 WHERE id=$2', [fixture.orgs.harbor, ticket]), error => error.code === '23503');
  await assert.rejects(database().query('INSERT INTO ticket_user_grants(tenant_id,ticket_id,user_id,granted_by) VALUES($1,$2,$3,$4)', [fixture.businesses.cedar, ticket, fixture.users.otherCustomer.id, fixture.users.admin.id]), error => error.code === '23503');
  await assert.rejects(database().query('INSERT INTO ticket_organization_grants(tenant_id,ticket_id,organization_id,granted_by) VALUES($1,$2,$3,$4)', [fixture.businesses.cedar, ticket, fixture.orgs.harbor, fixture.users.admin.id]), error => error.code === '23503');
});
test('expired, revoked, malformed and absent sessions cannot read or write', async () => {
  const expired = await login('agent'), revoked = await login('agent');
  await database().query('UPDATE sessions SET expires_at=now()-interval \'1 second\' WHERE token_hash=$1', [digest(expired)]);
  await signOut(revoked);
  for (const session of [undefined, 'bad-token', token(), expired, revoked]) {
    await rejected(workspaceData(session), 401);
    await rejected(mutate(session, 'create-ticket', ticketInput), 401);
  }
});
test('unconfigured recovery fails honestly for known and unknown accounts without issuing tokens', async () => {
  for (const email of [fixture.users.customer.email, 'unknown@example.invalid']) await rejected(requestRecovery({ workspace: 'synthetic-cedar', email }), 503);
  assert.equal((await database().query('SELECT count(*)::int count FROM recovery_tokens')).rows[0].count, 0);
});
test('recovery requests preserve valid links until redemption and recovery revokes sessions', async () => {
  process.env.RESEND_API_KEY = 'synthetic-non-live-key'; process.env.EMAIL_FROM = 'Resolve <support@example.invalid>';
  const originalFetch = globalThis.fetch, delivered = [];
  globalThis.fetch = async (url, options) => { assert.equal(url, 'https://api.resend.com/emails'); delivered.push(JSON.parse(options.body)); return Response.json({ id: randomUUID() }); };
  try {
    const input = { ...fixture.users.colleague };
    await requestRecovery(input); await requestRecovery(input);
    assert.equal(delivered.length, 2); assert.equal(delivered[0].subject, 'Reset your Resolve password');
    const first = delivered[0].text.match(/token=([a-f0-9]{64})/)[1], latest = delivered[1].text.match(/token=([a-f0-9]{64})/)[1];
    const changedPassword = 'Changed synthetic recovery password';
    const attempts = await Promise.allSettled([resetPassword({ token: first, password: changedPassword }), resetPassword({ token: first, password: changedPassword })]);
    assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
    await rejected(workspaceData(sessions.colleague), 401);
    await rejected(resetPassword({ token: first, password: fixture.password }), 400);
    await rejected(resetPassword({ token: latest, password: fixture.password }), 400);
    await rejected(login('colleague'), 401);
    sessions.colleague = await signIn({ ...fixture.users.colleague, password: changedPassword });

    const email = 'pending-recovery@example.invalid';
    await mutate(sessions.admin, 'contact', { name: 'Pending contact', email, role: 'customer' });
    const recipient = (await directory(sessions.admin)).contacts.find(person => person.email === email);
    await requestRecovery({ workspace: input.workspace, email });
    const invitation = (await issueInvitation(sessions.admin, { user_id: recipient.id })).split('#token=')[1];
    await requestRecovery({ workspace: input.workspace, email });
    const recoveries = delivered.slice(2).map(message => message.text.match(/token=([a-f0-9]{64})/)[1]);
    const valid = await database().query('SELECT 1 FROM recovery_tokens WHERE token_hash=ANY($1::text[]) AND used_at IS NULL AND expires_at>now()', [recoveries.map(value => RECOVERY_TOKEN_PREFIX + digest(value))]);
    assert.equal(valid.rowCount, 2);
    await resetPassword({ token: invitation, password: changedPassword });
    for (const token of [invitation, ...recoveries]) await rejected(resetPassword({ token, password: changedPassword }), 400);

    globalThis.fetch = async () => new Response('{}', { status: 500 });
    await rejected(requestRecovery(fixture.users.individual), 503);
    const unused = await database().query('SELECT token_hash FROM recovery_tokens WHERE used_at IS NULL');
    assert.equal(unused.rowCount, 0);
  } finally { globalThis.fetch = originalFetch; process.env.RESEND_API_KEY = ''; process.env.EMAIL_FROM = ''; }
});
test('expired, consumed and arbitrary recovery tokens cannot change a password', async () => {
  for (const state of ['expired', 'used']) {
    const secret = token();
    await database().query(`INSERT INTO recovery_tokens(token_hash,tenant_id,user_id,expires_at,used_at) VALUES($1,$2,$3,now()+$4 * interval '1 second',$5)`, [digest(secret), fixture.businesses.cedar, fixture.users.customer.id, state === 'expired' ? -60 : 600, state === 'used' ? new Date() : null]);
    await rejected(resetPassword({ token: secret, password: fixture.password }), 400);
  }
  await rejected(resetPassword({ token: token(), password: fixture.password }), 400);
});
test('overlapping password reset and authenticated read complete without deadlock and revoke the session', async () => {
  requireIsolatedDatabase();
  const secret = token(), session = await login('individualTwo');
  const controller = await database().connect();
  const barrier = 74283209;
  const settle = promise => promise.then(value => ({ value }), error => ({ error }));
  const waitForBackend = async (query, blocker) => {
    for (let attempt = 0; attempt < 500; attempt++) {
      const found = await database().query(`SELECT pid FROM pg_stat_activity
        WHERE datname=current_database() AND pid<>pg_backend_pid() AND state='active'
        AND query LIKE $1 AND $2::int=ANY(pg_blocking_pids(pid))`, [query, blocker]);
      if (found.rowCount) return found.rows[0].pid;
      await setTimeout(10);
    }
    assert.fail('Controlled overlap did not reach the expected database lock barrier.');
  };
  let resetting, reading;
  try {
    await controller.query('SELECT pg_advisory_lock($1)', [barrier]);
    const controllerPid = (await controller.query('SELECT pg_backend_pid() pid')).rows[0].pid;
    await database().query(`CREATE FUNCTION synthetic_reset_barrier() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_advisory_xact_lock(74283209); RETURN NEW; END $$`);
    await database().query(`CREATE TRIGGER synthetic_reset_barrier BEFORE UPDATE OF password_hash ON users
      FOR EACH ROW EXECUTE FUNCTION synthetic_reset_barrier()`);
    await database().query(`INSERT INTO recovery_tokens(token_hash,tenant_id,user_id,expires_at)
      VALUES($1,$2,$3,now()+interval '10 minutes')`, [digest(secret), fixture.businesses.cedar, fixture.users.individualTwo.id]);
    resetting = settle(resetPassword({ token: secret, password: fixture.password }));
    const resetPid = await waitForBackend('UPDATE users SET password_hash=%', controllerPid);
    reading = settle(workspaceData(session));
    await waitForBackend('SELECT u.id,u.tenant_id,%', resetPid);
    await controller.query('SELECT pg_advisory_unlock($1)', [barrier]);
    const [resetResult, readResult] = await Promise.all([resetting, reading]);
    assert.ifError(resetResult.error);
    assert.equal(readResult.error?.status, 401, 'Overlapping read must recheck the revoked session after acquiring the user lock.');
    await rejected(workspaceData(session), 401);
    assert.ok((await database().query('SELECT revoked_at FROM sessions WHERE token_hash=$1', [digest(session)])).rows[0].revoked_at);
    assert.equal((await workspaceData(await login('individualTwo'))).user.id, fixture.users.individualTwo.id);
  } finally {
    await controller.query('SELECT pg_advisory_unlock($1)', [barrier]);
    await Promise.all([resetting, reading]);
    await database().query('DROP TRIGGER IF EXISTS synthetic_reset_barrier ON users');
    await database().query('DROP FUNCTION IF EXISTS synthetic_reset_barrier()');
    controller.release();
  }
});
test('deactivation revokes access without destroying account or conversation history', async () => {
  await rejected(mutate(sessions.admin, 'deactivate-contact', { id: fixture.users.admin.id }), 400);
  assert.equal((await database().query("SELECT count(*)::int count FROM users WHERE tenant_id=$1 AND role='admin' AND active", [fixture.businesses.cedar])).rows[0].count, 1);
  await rejected(mutate(sessions.admin, 'deactivate-contact', { id: fixture.users.admin.id.toUpperCase() }), 400);
  assert.equal((await database().query('SELECT active FROM users WHERE id=$1', [fixture.users.admin.id])).rows[0].active, true);
  assert.equal((await workspaceData(sessions.admin)).user.id, fixture.users.admin.id);
  await mutate(sessions.admin, 'deactivate-contact', { id: fixture.users.individual.id });
  await rejected(workspaceData(sessions.individual), 401);
  await rejected(login('individual'), 401);
  assert.equal((await database().query('SELECT count(*)::int count FROM users WHERE id=$1', [fixture.users.individual.id])).rows[0].count, 1);
  assert.ok((await workspaceData(sessions.admin, 'all')).tickets.some(row => row.requester_id === fixture.users.individual.id));
});
test('database-backed rate limits survive transactions and reset only after the time window', async () => {
  const key = 'synthetic-limit-' + randomUUID();
  await rateLimit(key, 2); await rateLimit(key, 2); await rejected(rateLimit(key, 2), 429);
  await transaction(client => client.query('UPDATE rate_limits SET resets_at=now()-interval \'1 second\' WHERE key=$1', [digest(key)]));
  await rateLimit(key, 2);
});
test('concurrent public password checks leave a hash slot available for password updates', async () => {
  const { rows: [user] } = await database().query('SELECT password_hash FROM users WHERE id=$1', [fixture.users.otherAdmin.id]);
  const wrongPassword = 'Wrong synthetic password';
  const results = await Promise.allSettled([
    verifyPassword(wrongPassword, user.password_hash, '192.0.2.1'),
    verifyPassword(wrongPassword, user.password_hash, '192.0.2.1'),
    hashPassword(fixture.password),
    verifyPassword(fixture.password, user.password_hash, '192.0.2.2'),
  ]);
  for (const result of results) assert.equal(result.status, 'fulfilled');
  assert.equal(results[0].value, false);
  assert.equal(results[1].value, false);
  assert.match(results[2].value, /^scrypt-v1\$/);
  assert.equal(results[3].value, true);
});
test('authentication quotas preserve capacity for independent clients', async t => {
  const source = ip => trustedAuthSource(new Headers({ 'client-ip': ip }), 'client-ip');
  assert.equal(trustedAuthSource(new Headers({ 'client-ip': '192.0.2.1' }), ''), undefined);
  assert.equal(source('192.0.2.1, 192.0.2.2'), 'unknown');
  const limitedSource = source('192.0.2.1'), independentSource = source('192.0.2.2');
  const loginInput = { ...fixture.users.otherAdmin, password: fixture.password };
  const recoveryInput = fixture.users.individualTwo;
  const limitedAccount = { ...fixture.users.admin, password: fixture.password };
  const limitedToken = token();
  const limitedRecoveryGroup = `recovery:recipient:${fixture.businesses.harbor}`;
  const independentRecoveryGroup = `recovery:recipient:${fixture.businesses.cedar}`;
  const exhausted = [
    ['login:global', 500], ['recovery:global', 100], ['reset:global', 100],
    [limitedRecoveryGroup, 100],
    [`login:source:${limitedSource}`, 25], [`recovery:source:${limitedSource}`, 10], [`reset:source:${limitedSource}`, 10],
    [`login:${limitedAccount.workspace}:${limitedAccount.email}`, 10],
    [`recovery:${limitedAccount.workspace}:${limitedAccount.email}`, 3], [`reset:${digest(limitedToken)}`, 5],
  ];
  const exhaustedKeys = exhausted.map(([key]) => digest(key));
  t.after(() => database().query('DELETE FROM rate_limits WHERE key=ANY($1)', [exhaustedKeys]));
  await database().query(`INSERT INTO recovery_tokens(token_hash,tenant_id,user_id,expires_at)
    VALUES($1,$2,$3,now()+interval '10 minutes')`, [digest(limitedToken), fixture.businesses.harbor, fixture.users.otherAgent.id]);
  t.after(() => database().query('DELETE FROM recovery_tokens WHERE token_hash=$1', [digest(limitedToken)]));
  for (const [key, limit] of exhausted) {
    await database().query(`INSERT INTO rate_limits(key,count,resets_at) VALUES($1,$2,now()+interval '15 minutes')
      ON CONFLICT(key) DO UPDATE SET count=EXCLUDED.count,resets_at=EXCLUDED.resets_at`, [digest(key), limit]);
  }

  const reservedKeys = ['login:verified', limitedRecoveryGroup, independentRecoveryGroup, 'reset:verified'].map(digest);
  const readCapacity = async keys => (await database().query('SELECT key,count FROM rate_limits WHERE key=ANY($1) ORDER BY key', [keys])).rows;
  const originalFetch = globalThis.fetch;
  const { RESEND_API_KEY, EMAIL_FROM } = process.env;
  process.env.RESEND_API_KEY = 'synthetic-non-live-key';
  process.env.EMAIL_FROM = 'Resolve <support@example.invalid>';
  const delivered = [];
  globalThis.fetch = async (_url, options) => {
    delivered.push(JSON.parse(options.body));
    return Response.json({ id: randomUUID() });
  };
  try {
    const invalidLogin = error => error.status === 401 && error.message === 'Workspace, email or password is incorrect.';
    const nonexistent = { workspace: recoveryInput.workspace, email: 'unknown-quota@example.invalid' };
    const unenrolledAccount = { workspace: recoveryInput.workspace, email: 'new@example.invalid' };
    for (const account of [loginInput, fixture.users.individual, unenrolledAccount, nonexistent]) {
      await assert.rejects(signIn({ ...account, password: 'Wrong synthetic password' }), invalidLogin);
    }
    const derived = [];
    const realScrypt = crypto.scrypt;
    const scrypt = t.mock.method(crypto, 'scrypt', (secret, ...args) => {
      derived.push(secret);
      return realScrypt(secret, ...args);
    });
    syncBuiltinESMExports();
    try {
      const denied = [limitedAccount, nonexistent].map(account => assert.rejects(
        signIn({ ...account, password: 'Wrong exhausted fixture password' }), invalidLogin,
      ));
      const eligible = signIn(loginInput);
      await Promise.all([...denied, eligible.then(session => assert.match(session, /^[a-f0-9]{64}$/))]);
      assert.deepEqual(derived, [fixture.password]);
    } finally {
      scrypt.mock.restore();
      syncBuiltinESMExports();
    }
    await requestRecovery(nonexistent);
    const unissuedToken = token();
    await rejected(resetPassword({ token: unissuedToken, password: fixture.password }), 429);
    const unallocatedKeys = [
      `login:${nonexistent.workspace}:${nonexistent.email}`,
      `recovery:${nonexistent.workspace}:${nonexistent.email}`,
      `reset:${digest(unissuedToken)}`,
    ].map(digest);
    assert.equal((await database().query('SELECT key FROM rate_limits WHERE key=ANY($1)', [unallocatedKeys])).rowCount, 0);

    for (const recipient of [fixture.users.otherAdmin, fixture.users.otherAgent]) {
      await requestRecovery(recipient, independentSource);
    }
    assert.equal(delivered.length, 0);
    await requestRecovery(recoveryInput, independentSource);
    assert.equal(delivered.length, 1);
    const linkToken = delivered[0].text.match(/token=([a-f0-9]{64})/)[1];
    const resetInput = { token: linkToken, password: fixture.password };
    const protectedKeys = [...reservedKeys, ...[
      `login:${loginInput.workspace}:${loginInput.email}`,
      `recovery:${recoveryInput.workspace}:${recoveryInput.email}`,
      `reset:${digest(linkToken)}`,
    ].map(digest)];
    const capacity = await readCapacity(protectedKeys);
    for (let attempt = 0; attempt < 2; attempt++) {
      await rejected(signIn(loginInput, limitedSource), 429);
      await rejected(requestRecovery(recoveryInput, limitedSource), 429);
      await rejected(resetPassword(resetInput, limitedSource), 429);
    }
    await assert.rejects(signIn(limitedAccount, independentSource), invalidLogin);
    const deliveriesBeforeLimit = delivered.length;
    const linksBeforeLimit = await database().query('SELECT token_hash FROM recovery_tokens WHERE user_id=$1', [limitedAccount.id]);
    assert.deepEqual(await requestRecovery(limitedAccount, independentSource), await requestRecovery(nonexistent, independentSource));
    assert.equal(delivered.length, deliveriesBeforeLimit);
    assert.deepEqual((await database().query('SELECT token_hash FROM recovery_tokens WHERE user_id=$1', [limitedAccount.id])).rows, linksBeforeLimit.rows);
    await rejected(resetPassword({ ...resetInput, token: limitedToken }, independentSource), 429);
    assert.deepEqual(await readCapacity(protectedKeys), capacity);
    const { rows: [user] } = await database().query('SELECT password_hash FROM users WHERE id=$1', [loginInput.id]);
    const concurrent = await Promise.allSettled([
      verifyPassword('Wrong synthetic password', user.password_hash, '192.0.2.3'),
      verifyPassword('Wrong synthetic password', user.password_hash, '192.0.2.3'),
      resetPassword(resetInput, independentSource),
      signIn(loginInput, independentSource),
    ]);
    for (const result of concurrent) assert.equal(result.status, 'fulfilled');
    assert.equal(concurrent[0].value, false);
    assert.equal(concurrent[1].value, false);
    const used = await database().query('SELECT used_at FROM recovery_tokens WHERE token_hash=$1', [RECOVERY_TOKEN_PREFIX + digest(linkToken)]);
    assert.ok(used.rows[0].used_at);
    const session = concurrent[3].value;
    assert.equal((await workspaceData(session)).user.id, loginInput.id);

    const independentLogins = await Promise.all([login('agent'), login('customer'), login('individualTwo')]);
    assert.deepEqual(await Promise.all(independentLogins.map(async session => (await workspaceData(session)).user.id)),
      [fixture.users.agent.id, fixture.users.customer.id, fixture.users.individualTwo.id]);

    const providerEntered = Promise.withResolvers(), releaseProvider = Promise.withResolvers();
    const sendMail = globalThis.fetch;
    globalThis.fetch = async (url, options) => {
      if (JSON.parse(options.body).to[0] === fixture.users.agent.email) {
        providerEntered.resolve();
        await releaseProvider.promise;
      }
      return sendMail(url, options);
    };
    const first = requestRecovery(fixture.users.agent);
    try {
      await Promise.race([providerEntered.promise, first.then(() => assert.fail('The first request did not reach the mail fixture'))]);
      await requestRecovery(fixture.users.customer);
      assert.equal(delivered.at(-1).to[0], fixture.users.customer.email);
    } finally {
      releaseProvider.resolve();
      await first;
    }
    assert.equal(delivered.at(-1).to[0], fixture.users.agent.email);
  } finally {
    globalThis.fetch = originalFetch;
    if (RESEND_API_KEY === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = RESEND_API_KEY;
    if (EMAIL_FROM === undefined) delete process.env.EMAIL_FROM;
    else process.env.EMAIL_FROM = EMAIL_FROM;
  }
});
test('verification timeout and unmatched logins share a generic failure without charging the account', async t => {
  const hooks=registerHooks({
    resolve(specifier, context, next) { return next(specifier==='next/server'?'next/server.js':specifier,context); },
  });
  t.after(()=>hooks.deregister());
  const {POST}=await import('../app/api/actions/[operation]/route.ts');
  const {NextRequest}=await import('next/server.js');
  const request=(account,secret='Wrong fictional password')=>POST(new NextRequest(process.env.APP_ORIGIN+'/api/actions/login',{
    method:'POST',headers:{origin:process.env.APP_ORIGIN},
    body:new URLSearchParams({workspace:account.workspace,email:account.email,password:secret}),
  }),{params:Promise.resolve({operation:'login'})});
  const started=Promise.withResolvers();
  let completeHash;
  const hash=t.mock.method(crypto,'scrypt',(...args)=>{
    completeHash=args.at(-1);
    started.resolve();
  });
  syncBuiltinESMExports();
  const active=request(fixture.users.agent);
  try {
    await started.promise;
    const account=fixture.users.customer;
    const quotaKey=digest(`login:${account.workspace}:${account.email}`);
    const quota=async ()=>(await database().query('SELECT count FROM rate_limits WHERE key=$1',[quotaKey])).rows;
    const before=await quota();
    const check=async (candidate,secret)=>{
      const startedAt=performance.now();
      const response=await request(candidate,secret);
      return {status:response.status,body:await response.json(),cookie:response.headers.get('set-cookie'),elapsed:performance.now()-startedAt};
    };
    const [known,unknown]=await Promise.all([
      check(account,fixture.password),
      check({workspace:fixture.users.customer.workspace,email:'unmatched-timing@example.invalid'}),
    ]);
    assert.equal(known.status,401);
    assert.deepEqual({status:known.status,body:known.body,cookie:known.cookie},
      {status:unknown.status,body:unknown.body,cookie:unknown.cookie});
    assert.equal(known.cookie,null);
    assert.ok(Math.abs(known.elapsed-unknown.elapsed)<200);
    assert.equal(hash.mock.callCount(),1);
    assert.deepEqual(await quota(),before);
  } finally {
    completeHash?.(null,Buffer.alloc(64));
    await active;
    hash.mock.restore();
    syncBuiltinESMExports();
  }
});

test('an unmatched login leaves verification available for a valid login', async t => {
  const hooks=registerHooks({
    resolve(specifier, context, next) { return next(specifier==='next/server'?'next/server.js':specifier,context); },
  });
  t.after(()=>hooks.deregister());
  const {POST}=await import('../app/api/actions/[operation]/route.ts');
  const {NextRequest}=await import('next/server.js');
  const loginRequest=(account,secret)=>POST(new NextRequest(process.env.APP_ORIGIN+'/api/actions/login',{
    method:'POST',headers:{origin:process.env.APP_ORIGIN},
    body:new URLSearchParams({workspace:account.workspace,email:account.email,password:secret}),
  }),{params:Promise.resolve({operation:'login'})});
  const valid=fixture.users.otherAdmin;
  const blocker=fixture.users.agent;
  const missingAccounts=Array.from({length:8},(_,i)=>({workspace:valid.workspace,email:`unmatched-verification-${i}@example.invalid`}));
  const heldSecret='Held fictional password';
  const fixtureSecret='Unmatched fixture password';
  const db=database();
  await db.query('DELETE FROM rate_limits WHERE key=ANY($1::text[])',[
    ['login:global',`login:${valid.workspace}:${valid.email}`,`login:${blocker.workspace}:${blocker.email}`].map(digest),
  ]);
  const examined=Promise.withResolvers(),firstVerification=Promise.withResolvers();
  let observed=0;
  const query=db.query.bind(db);
  t.mock.method(db,'query',(...args)=>{
    const result=query(...args);
    if(String(args[0]).startsWith('SELECT u.id,u.tenant_id,u.password_hash')&&missingAccounts.some(account=>account.email===args[1]?.[1])) {
      return result.then(row=>{
        if(++observed===missingAccounts.length)setImmediate(examined.resolve);
        return row;
      });
    }
    return result;
  });
  const scrypt=crypto.scrypt;
  let finishVerification;
  const pending=[];
  const mockedHash=t.mock.method(crypto,'scrypt',(secret,...args)=>{
    if(secret===heldSecret){
      finishVerification=args.at(-1);
      firstVerification.resolve();
    } else if(secret===fixtureSecret)pending.push(args.at(-1));
    else return scrypt(secret,...args);
  });
  syncBuiltinESMExports();
  const active=loginRequest(blocker,heldSecret);
  let unknown=[],eligible;
  try {
    await firstVerification.promise;
    unknown=missingAccounts.map(account=>loginRequest(account,fixtureSecret));
    await Promise.race([examined.promise,Promise.all(unknown).then(()=>assert.fail('Expected the unmatched login lookups'))]);
    eligible=loginRequest(valid,fixture.password);
    await setTimeout(40);
    finishVerification(null,Buffer.alloc(64));
    finishVerification=undefined;
    const response=await eligible;
    assert.equal(response.status,200,await response.clone().text());
    assert.ok(response.headers.get('set-cookie'));
    assert.ok((await Promise.all(unknown)).every(response=>response.status===401));
    assert.deepEqual(pending,[]);
  } finally {
    finishVerification?.(null,Buffer.alloc(64));
    for(const callback of pending)callback(null,Buffer.alloc(64));
    await Promise.allSettled([active,eligible,...unknown]);
    mockedHash.mock.restore();
    syncBuiltinESMExports();
  }
});

test('a password check that finishes after the sign-in deadline cannot start a session', {timeout:10000}, async t => {
  const account=fixture.users.otherAdmin;
  const db=database();
  const {rows:[user]}=await db.query('SELECT password_hash FROM users WHERE id=$1',[account.id]);
  const sessions=async()=> (await db.query('SELECT count(*)::int AS count FROM sessions WHERE user_id=$1',[account.id])).rows[0].count;
  const before=await sessions();
  const started=Promise.withResolvers();
  const hash=t.mock.method(crypto,'scrypt',(_password,...args)=>started.resolve(args.at(-1)));
  syncBuiltinESMExports();
  let finish;
  try {
    await db.query('DELETE FROM rate_limits WHERE key=$1',[digest(`login:${account.workspace}:${account.email}`)]);
    const rejectedLogin=assert.rejects(signIn({...account,password:fixture.password}),{status:401});
    finish=await started.promise;
    await rejectedLogin;
    finish(null,Buffer.from(user.password_hash.split('$')[2],'hex'));
    finish=undefined;
    assert.equal(await sessions(),before);
  } finally {
    finish?.(null,Buffer.alloc(64));
    hash.mock.restore();
    syncBuiltinESMExports();
  }
});

test('complete group, record, organization-grant and revocation matrix for reads and writes', async () => {
  await permissionCases(fixture, sessions);
});

test('lifecycle, durable scoped drafts, duplicate/conflicting sends, participants and offline outbox', async () => {
  await lifecycleCases(fixture, sessions);
});
test('secure email dispatch, authenticated intake and replay, isolated triage and protected file matrix', async () => {
  await mailCases(fixture, sessions);
});
test('workspace combined filters, private saved views, real pagination and authorized atomic bulk changes', async () => {
  await workspaceCases(fixture, sessions);
});
test('collaboration canned replies, scoped mentions, private notifications and expiring presence', async () => {
  await collaborationCases(fixture, sessions);
});
test('collaboration durable draft saves replay across expired sessions without stale or duplicate sends', async () => {
  await draftRecoveryCases(fixture, sessions);
});
test('merge preservation, read-only secondaries, incompatible access rejection and old-thread routing', async () => {
  await mergeCases(fixture, sessions);
});

test('browser setup and one-use invitations keep account roles and workspace boundaries', async () => {
  const originalUrl = process.env.DATABASE_URL;
  const originalEnvironment = { ...process.env };
  const auth = await startAuthEmulator();
  const publisher = await startPublisherFixture();
  await database().query('CREATE SCHEMA launch_synthetic');
  await closeDatabase();
  const launchUrl = new URL(originalUrl);
  launchUrl.searchParams.set('options', '-csearch_path=launch_synthetic');
  process.env.DATABASE_URL = launchUrl.href;
  Object.assign(process.env, auth.environment, { NEANDER_AUTH_FIRST_PUBLISHER_URL: publisher.url, APP_ORIGIN: 'http://127.0.0.1:3000' });
  try {
    const { completeFirstSetup, firstSetupAvailable, requestFirstSetupLink } = await import('../lib/auth.ts');
    await migrate();
    assert.equal(await firstSetupAvailable(), true);
    const input = { workspace: 'first-support', business: 'First Support', name: 'Admin', email: 'admin@example.invalid', password: 'Synthetic admin password' };
    await rejected(requestFirstSetupLink(input), 409);
    publisher.setEmail(input.email);
    const unrelated = 'other@example.invalid';
    await requestFirstSetupLink({ email: unrelated });
    assert.equal(await readPublisherLink(unrelated), undefined);
    await requestFirstSetupLink(input);
    const code = (await readPublisherLink(input.email))?.oobCode;
    assert.ok(code);
    await rejected(completeFirstSetup({ ...input, email: unrelated, code }), 403);
    await rejected(completeFirstSetup({ ...input, code: 'invalid-link' }), 401);
    assert.equal((await database().query('SELECT count(*)::int count FROM businesses')).rows[0].count, 0);
    const create = () => completeFirstSetup({ ...input, code });
    const result = await Promise.allSettled([create(), create()]);
    assert.equal(result.filter(item => item.status === 'fulfilled').length, 1);
    assert.equal(result.find(item => item.status === 'rejected').reason.status, 409);
    const session = result.find(item => item.status === 'fulfilled').value;
    assert.equal((await workspaceData(session)).user.role, 'admin');
    assert.equal(await firstSetupAvailable(), false);
    await mutate(session, 'contact', { name: 'Support Agent', email: 'agent@example.invalid', role: 'agent' });
    const recipient = (await directory(session)).contacts.find(person => person.role === 'agent');
    assert.equal(recipient.can_invite, true);
    await rejected(issueInvitation(undefined, { user_id: recipient.id }), 401);
    const legacy = token(), managedRecovery = token();
    const tenant = (await workspaceData(session)).user.tenant_id;
    await database().query(`INSERT INTO recovery_tokens(token_hash,tenant_id,user_id,expires_at)
      VALUES($1,$3,$4,now()+interval '30 minutes'),($2,$3,$4,now()+interval '30 minutes')`,
    [digest(legacy),digest(managedRecovery),tenant,recipient.id]);
    await database().query('INSERT INTO managed_mail_jobs(id,tenant_id,recovery_hash,recipient) VALUES($1,$2,$3,$4)',
      [randomUUID(),tenant,digest(managedRecovery),recipient.email]);
    const invitation = async () => (await issueInvitation(session, { user_id: recipient.id })).split('#token=')[1];
    const oldLink = await invitation(), currentLink = await invitation();
    const nextPassword = 'Synthetic agent password';
    await rejected(resetPassword({ token: legacy, password: nextPassword }), 400);
    assert.equal((await database().query('SELECT used_at FROM recovery_tokens WHERE token_hash=$1',[digest(managedRecovery)])).rows[0].used_at,null);
    await rejected(resetPassword({ token: oldLink, password: nextPassword }), 400);
    await resetPassword({ token: currentLink, password: nextPassword });
    await rejected(resetPassword({ token: currentLink, password: nextPassword }), 400);
    const agent = await signIn({ workspace: input.workspace, email: recipient.email, password: nextPassword });
    assert.equal((await workspaceData(agent)).user.role, 'agent');
    assert.equal((await directory(session)).contacts.find(person => person.id === recipient.id).can_invite, false);
    await rejected(issueInvitation(agent, { user_id: recipient.id }), 403);
    await rejected(issueInvitation(session, { user_id: recipient.id }), 404);
  } finally {
    await closeDatabase();
    process.env.DATABASE_URL = originalUrl;
    await publisher.close();
    await auth.close();
    process.env = originalEnvironment;
  }
});
