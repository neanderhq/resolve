import assert from 'node:assert/strict';
import { test, before, after } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setImmediate as nextTurn, setTimeout } from 'node:timers/promises';
import { getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import Module from 'node:module';
import { NextRequest } from 'next/server.js';
import { POST as submitAction } from '../app/api/actions/[operation]/route.ts';
import { migrate } from '../scripts/migrate.mjs';
import { fixtures, requireIsolatedDatabase } from '../scripts/fixtures.mjs';
import { database, transaction, closeDatabase } from '../lib/db.ts';
import { signIn, signOut, requestRecovery, resetPassword, asksWorkspace, bootstrap, shortName, rateLimit, RECOVERY_TOKEN_PREFIX } from '../lib/auth.ts';
import { digest, SESSION_COOKIE, token } from '../lib/security.ts';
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
    // With one company, email and password are enough, and what an old form still sends does no harm.
    for (const old of [{}, { workspace: '' }, { workspace: 'something-else' }, { workspace: 'Not a valid one!' }]) assert.equal((await workspaceData(await signIn({ ...old, email: ' First@Example.invalid', password: secret }))).user.email, 'first@example.invalid');
    const answers = [];
    for (const wrong of [{ email: 'first@example.invalid', password: 'wrong-password-value' }, { email: 'nobody@example.invalid', password: secret }, { email: 'legacy-agent@example.invalid', password: secret, off: true }]) {
      if (wrong.off) await database().query("UPDATE users SET active=false WHERE email='legacy-agent@example.invalid'");
      await signIn(wrong).then(() => assert.fail('signed in'), error => answers.push([error.status, error.message]));
    }
    assert.deepEqual(answers, Array(3).fill([401, 'The email or password is not right.']));
    for (let round = 0; round < 9; round++) await rejected(signIn({ email: 'nobody@example.invalid', password: 'x' }), 401);
    await rejected(signIn({ email: 'nobody@example.invalid', password: 'x' }), 429);
    assert.ok(await signIn({ email: 'first@example.invalid', password: secret }), 'Others can still sign in');
    assert.equal(await asksWorkspace(), false);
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
  // Two companies know this address with the same password. Without a company nobody is signed in, and none is guessed.
  assert.equal(await asksWorkspace(), true);
  const before = (await database().query('SELECT count(*)::int count FROM sessions')).rows[0].count;
  for (const email of [fixture.users.customer.email, fixture.users.admin.email, 'unknown@example.invalid']) { await rejected(signIn({ email, password: fixture.password }), 400); await rejected(requestRecovery({ email }), 400); }
  assert.equal((await database().query('SELECT count(*)::int count FROM sessions')).rows[0].count, before);
  const result = await database().query('SELECT token_hash FROM sessions WHERE token_hash=$1', [digest(sessions.customer)]);
  assert.equal(result.rowCount, 1); assert.notEqual(result.rows[0].token_hash, sessions.customer);
  assert.equal('password_hash' in (await workspaceData(sessions.admin)).user, false);
});
test('a new company gets its web address from its name', () => {
  for (const [name, address] of [['Juniper Support', 'juniper-support'], ['Müller & Söhne GmbH', 'muller-sohne-gmbh'], ['  A.B.C. ', 'a-b-c'], ['株式会社', 'support'], ['X', 'support'], ['a'.repeat(62) + ' b c', 'a'.repeat(62)]]) { assert.equal(shortName(name), address); assert.match(address, /^[a-z0-9][a-z0-9-]{1,62}$/); }
});
test('customer intake derives tenant, requester and organization on the server; separate organizations and businesses are isolated', async () => {
  ticket = (await mutate(sessions.customer, 'create-ticket', { ...ticketInput, tenant_id: fixture.businesses.harbor, requester_id: fixture.users.otherCustomer.id, organization_id: fixture.orgs.beacon })).split('/').pop();
  const data = await ticketData(sessions.customer, ticket);
  assert.equal(data.ticket.requester_id, fixture.users.customer.id); assert.equal(data.ticket.organization_id, fixture.orgs.atlas);
  await rejected(ticketData(sessions.colleague, ticket), 404);
  for (const key of ['colleague', 'otherOrg', 'otherAdmin', 'otherAgent', 'otherCustomer', 'individual', 'otherManager']) {
    await rejected(ticketData(sessions[key], ticket), 404);
    await rejected(mutate(sessions[key], 'reply', { ticket_id: ticket, body: 'forbidden' }), 404);
    await rejected(mutate(sessions[key], 'status', { ticket_id: ticket, status: 'resolved' }), 404);
    assert.equal((await workspaceData(sessions[key], 'all')).tickets.length, 0);
  }
  // It has no group yet, so all staff see that it waits.
  for (const key of ['agent', 'manager', 'outsideAgent', 'outsideManager']) assert.deepEqual((await workspaceData(sessions[key], 'unassigned')).tickets.map(row => row.id), [ticket]);
  await mutate(sessions.admin, 'assign', { ticket_id: ticket, group_id: fixture.groups.cedar, priority: 'normal' });
  for (const key of ['outsideAgent', 'outsideManager']) await rejected(ticketData(sessions[key], ticket), 404);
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
    assert.equal(delivered.length, 2); assert.equal(delivered[0].subject, 'Cedar Support (synthetic): Reset your password');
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
test('complete group, record, organization-grant and revocation matrix for reads and writes', async () => {
  await permissionCases(fixture, sessions);
});

test('staff service checks preserve access and hand off the same ticket only once', async () => {
  const { groups, users } = fixture;
  const label = 'Fictional equipment check';
  const subject = 'Fictional equipment support request';
  const policyName = 'Fictional specialist SLA';
  const tier = 'Fictional specialist tier';
  const settings = { label, specialist_group_id: groups.restricted };
  await rejected(mutate(sessions.agent, 'service-check-settings', settings), 403);
  await rejected(mutate(sessions.admin, 'service-check-settings', { ...settings, specialist_group_id: groups.harbor }), 400);
  await mutate(sessions.admin, 'service-check-settings', settings);
  const path = await mutate(sessions.customer, 'create-ticket', { ...ticketInput, subject });
  const id = path.split('/').pop();
  await mutate(sessions.admin, 'assign', {
    ticket_id: id, group_id: groups.cedar, assignee_id: users.agent.id, priority: 'normal',
  });
  await mutate(sessions.admin, 'ticket-grant', { ticket_id: id, kind: 'user', target_id: users.outsideManager.id });
  const { ticket: initialTicket } = await ticketData(sessions.admin, id);
  await mutate(sessions.admin, 'sla-tier', { ticket_id: id, version: initialTicket.version, support_tier: tier });
  await mutate(sessions.admin, 'sla-policy', {
    name: policyName, group_id: groups.restricted, tier, priority: '*', response_minutes: '30', resolution_minutes: '60',
    timezone: 'UTC', weekly: JSON.stringify(Array.from({ length: 7 }, () => [[0, 1440]])),
  });
  const request = async outcome => {
    const data = await ticketData(sessions.agent, id);
    assert.equal(data.serviceCheck.label, label);
    return {
      ticket_id: id, actor_id: users.agent.id, version: data.ticket.version, outcome,
      settings_revision: data.serviceCheck.revision, submission_id: randomUUID(),
    };
  };
  const failed = await request('failed');
  await rejected(mutate(sessions.customer, 'service-check', { ...failed, actor_id: users.customer.id }), 403);
  await rejected(mutate(sessions.otherAdmin, 'service-check', { ...failed, actor_id: users.otherAdmin.id }), 404);
  assert.equal((await ticketData(sessions.outsideManager, id)).serviceCheck, null);
  await rejected(mutate(sessions.outsideManager, 'service-check', { ...failed, actor_id: users.outsideManager.id }), 404);
  await rejected(mutate(sessions.agent, 'assign', { ticket_id: id, group_id: groups.restricted, priority: 'normal' }), 409);

  await mutate(sessions.admin, 'service-check-settings', settings);
  await rejected(mutate(sessions.agent, 'service-check', failed), 409);
  assert.equal(await mutate(sessions.agent, 'service-check', await request('passed')), path);
  const passed = await ticketData(sessions.agent, id);
  assert.equal(passed.serviceCheck.outcome, 'passed');
  assert.equal(passed.ticket.group_id, groups.cedar);
  assert.equal(passed.ticket.assignee_id, users.agent.id);
  assert.equal(passed.messages.filter(message => message.private).length, 0);

  const submission = await request('failed');
  const sendFailed = () => submitAction(new NextRequest(`${process.env.APP_ORIGIN}/api/actions/service-check`, {
    method: 'POST',
    headers: { origin: process.env.APP_ORIGIN, cookie: `${SESSION_COOKIE}=${sessions.agent}` },
    body: new URLSearchParams(submission),
  }), { params: Promise.resolve({ operation: 'service-check' }) });
  const responses = await Promise.all([sendFailed(), sendFailed()]);
  assert.deepEqual(responses.map(response => response.status), [200, 200]);
  assert.deepEqual(await Promise.all(responses.map(response => response.json())), [{ redirect: '/' }, { redirect: '/' }]);
  await rejected(ticketData(sessions.agent, id), 404);
  await rejected(mutate(sessions.agent, 'service-check', { ...submission, outcome: 'passed' }), 409);
  const routed = await ticketData(sessions.outsideAgent, id);
  assert.equal(routed.ticket.id, id);
  assert.equal(routed.ticket.group_id, groups.restricted);
  assert.equal(routed.ticket.assignee_id, null);
  assert.equal(routed.serviceCheck.outcome, 'failed');
  const note = 'Service check failed. Handed off to the specialist group.';
  assert.deepEqual(routed.messages.filter(message => message.private).map(message => message.body), [note]);
  assert.equal(routed.deliveries.length, 0);
  assert.equal(routed.sla.policy.name, policyName);
  assert.ok(routed.ticket.group_name);
  assert.ok(routed.sla.responseDue);

  const inbox = await workspaceData(sessions.customer);
  assert.equal(inbox.tickets.find(row => row.id === id)?.subject, subject);
  const customer = await ticketData(sessions.customer, id);
  assert.equal(customer.ticket.id, id);
  assert.equal(customer.serviceCheck, null);
  assert.ok(customer.messages.some(message => message.body === ticketInput.body));
  assert.equal(customer.messages.some(message => message.private), false);
  assert.equal(customer.sla.policy.response_minutes, 30);
  assert.equal(customer.sla.responseDue, routed.sla.responseDue);
  assert.equal(customer.sla.resolutionDue, routed.sla.resolutionDue);
  for (const view of [inbox, customer]) {
    const payload = JSON.stringify(view);
    for (const privateValue of [groups.restricted, routed.ticket.group_name, policyName, tier, label, note]) {
      assert.ok(!payload.includes(privateValue), `Customer data excludes ${privateValue}`);
    }
  }

  await mutate(sessions.admin, 'assign', { ticket_id: id, group_id: groups.cedar, priority: 'normal' });
  await mutate(sessions.agent, 'service-check', await request('failed'));
  const retried = await ticketData(sessions.agent, id);
  assert.equal(retried.ticket.group_id, groups.cedar);
  assert.equal(retried.messages.filter(message => message.private).length, 1);
  assert.equal((await database().query('SELECT count(*)::int AS count FROM tickets WHERE followup_of=$1', [id])).rows[0].count, 0);
  await mutate(sessions.admin, 'service-check-settings', { label });
  assert.equal((await ticketData(sessions.agent, id)).serviceCheck.revision, null);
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

test('browser setup and one-use invitations keep account roles and workspace boundaries', async t => {
  const originalUrl = process.env.DATABASE_URL;
  const originalEnvironment = { ...process.env };
  const auth = await startAuthEmulator();
  let beforePublisherReply;
  const publisher = await startPublisherFixture(() => beforePublisherReply?.());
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
    const input = { business: 'First Support', name: 'Admin', email: 'admin@example.invalid', password: 'Synthetic admin password' };
    await rejected(requestFirstSetupLink(input), 409);
    publisher.setEmail(input.email);
    const unrelated = 'other@example.invalid';
    await requestFirstSetupLink({ email: unrelated });
    assert.equal(await readPublisherLink(unrelated), undefined);
    let lastCode;
    const freshCode = async () => {
      await requestFirstSetupLink(input);
      const code = (await readPublisherLink(input.email, lastCode))?.oobCode;
      assert.ok(code);
      lastCode = code;
      return code;
    };
    const credentialCode = await freshCode();
    await rejected(completeFirstSetup({ ...input, email: unrelated, code: credentialCode }), 403);
    await rejected(completeFirstSetup({ ...input, code: 'invalid-link' }), 401);
    await auth.auth.createUser({ email: input.email, emailVerified: true });
    const create = (workspace, claimCode) => submitAction(new NextRequest(`${process.env.APP_ORIGIN}/api/actions/setup`, {
      method: 'POST', headers: { origin: process.env.APP_ORIGIN },
      body: new URLSearchParams({ ...input, ...(workspace ? { workspace } : {}), code: claimCode }),
    }), { params: Promise.resolve({ operation: 'setup' }) });
    const setupCounts = async () => {
      const { rows: [counts] } = await database().query(`SELECT
        (SELECT count(*)::int FROM businesses) AS businesses,
        (SELECT count(*)::int FROM users WHERE role='admin') AS admins,
        (SELECT count(*)::int FROM sessions) AS sessions`);
      return counts;
    };
    const emptySetup = { businesses: 0, admins: 0, sessions: 0 };
    assert.deepEqual(await setupCounts(), emptySetup);
    const waitAtProvider = (claim, arrival) => Promise.race([
      arrival.promise,
      claim.then(response => assert.fail(`Setup returned ${response.status} before reaching publisher verification.`)),
    ]);
    const assertSetupDeadline = async (testContext, claimCode, stubProvider) => {
      const arrival = Promise.withResolvers();
      const release = Promise.withResolvers();
      let sdkResult;
      stubProvider(complete => {
        // Start the virtual clock at SDK entry so database and HTTP setup use real timers.
        testContext.mock.timers.enable({ apis: ['setTimeout'] });
        sdkResult = release.promise.then(complete);
        arrival.resolve();
        return sdkResult;
      });

      let responded = false;
      const claim = create(input.workspace, claimCode).then(response => {
        responded = true;
        return response;
      });
      try {
        await waitAtProvider(claim, arrival);
        testContext.mock.timers.tick(7999);
        await nextTurn();
        assert.equal(responded, false, 'Setup must still wait just before the SDK deadline.');
        testContext.mock.timers.tick(1);
        const response = await Promise.race([
          claim,
          nextTurn().then(() => assert.fail('Setup did not respond at the eight-second SDK deadline.')),
        ]);
        testContext.mock.timers.reset();
        assert.equal(response.status, 503);
        assert.equal(response.cookies.has(SESSION_COOKIE), false);
        assert.deepEqual(await response.json(), {
          error: 'Publisher verification is temporarily unavailable. Try again in a moment.',
        });
        assert.deepEqual(await setupCounts(), emptySetup, 'The timed-out claim must leave setup empty.');

        release.resolve();
        await sdkResult;
        await nextTurn();
        assert.deepEqual(await setupCounts(), emptySetup, 'A late SDK success must leave setup empty.');
      } finally {
        testContext.mock.timers.reset();
        release.resolve();
        await Promise.allSettled([claim, sdkResult]);
      }
    };

    await t.test('setup returns 503 when the mounted publisher adapter reaches its deadline', async t => {
      const runtime = 'https://publisher.example.invalid';
      process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL = runtime + '/cloud/auth/first-publisher';
      process.env.NEANDER_AUTH_CREDENTIAL_MODE = 'app-pass';
      process.env.NEANDER_PUBLISHED_RUNTIME_URL = runtime;
      const originalRequire = Module.prototype.require;
      let adapterCalls = 0;
      try {
        await assertSetupDeadline(t, credentialCode, hold => {
          t.mock.method(Module.prototype, 'require', function(name) {
            if (this.filename === '/run/secrets/package.json' && name === './publisher.cjs') {
              return {requestFirstPublisher: () => { adapterCalls++; return hold(() => Response.json({email: input.email})); }};
            }
            return originalRequire.call(this, name);
          });
        });
        assert.equal(adapterCalls, 1);
      } finally {
        process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL = publisher.url;
        delete process.env.NEANDER_AUTH_CREDENTIAL_MODE;
        delete process.env.NEANDER_PUBLISHED_RUNTIME_URL;
      }
    });
    const verificationCode = await freshCode();
    await t.test('setup returns 503 when revocation-aware Firebase verification reaches its deadline', async t => {
      const tenantId = auth.environment.NEANDER_AUTH_TENANT_ID;
      const tenantAuth = getAuth(getApp('resolve')).tenantManager().authForTenant(tenantId);
      const verifyIdToken = tenantAuth.verifyIdToken.bind(tenantAuth);
      await assertSetupDeadline(t, verificationCode, hold => {
        t.mock.method(tenantAuth, 'verifyIdToken', (idToken, checkRevoked) => {
          assert.equal(checkRevoked, true);
          return hold(async () => {
            const verified = await verifyIdToken(idToken, checkRevoked);
            assert.equal(verified.email, input.email);
            assert.equal(verified.email_verified, true);
            assert.equal(verified.firebase.tenant, tenantId);
            return verified;
          });
        });
      });
    });

    const code = await freshCode();
    const secondCode = await freshCode();
    const arrivals = [Promise.withResolvers(), Promise.withResolvers()];
    const release = Promise.withResolvers();
    let providerRequests = 0;
    beforePublisherReply = () => {
      arrivals[providerRequests++]?.resolve();
      return release.promise;
    };
    const claims = [];
    try {
      claims.push(create(input.workspace, code));
      await waitAtProvider(claims[0], arrivals[0]);
      const pool = database();
      assert.equal(pool.totalCount - pool.idleCount, 0, 'Waiting publisher verification must release the application connection.');
      const { rows: [lock] } = await pool.query(`SELECT EXISTS (SELECT 1 FROM pg_locks
        WHERE locktype='advisory' AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
        AND classid=0 AND objid=74283201 AND objsubid=1 AND granted) AS held`);
      assert.equal(lock.held, false, 'Waiting publisher verification must leave the bootstrap lock free.');
      claims.push(create('second-support', secondCode));
      await waitAtProvider(claims[1], arrivals[1]);
    } finally {
      release.resolve();
      await Promise.allSettled(claims);
    }
    const result = await Promise.all(claims);
    assert.deepEqual(result.map(response => response.status).sort(), [200, 409]);
    assert.deepEqual(await setupCounts(), { businesses: 1, admins: 1, sessions: 1 });
    const winner = result.find(response => response.status === 200);
    const session = winner.cookies.get(SESSION_COOKIE)?.value;
    assert.ok(session);
    const { user: administrator } = await workspaceData(session);
    assert.equal(administrator.role, 'admin');
    assert.equal(await firstSetupAvailable(), false);
    assert.equal((await create('another-support', code)).status, 409);
    assert.equal(providerRequests, 2, 'Completed setup must reject claims before contacting the publisher.');
    await mutate(session, 'contact', { name: 'Support Agent', email: 'agent@example.invalid', role: 'agent' });
    const recipient = (await directory(session)).contacts.find(person => person.role === 'agent');
    assert.equal(recipient.can_invite, true);
    await rejected(issueInvitation(undefined, { user_id: recipient.id }), 401);
    const legacy = token(), managedRecovery = token();
    const tenant = administrator.tenant_id;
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
    const agent = await signIn({ workspace: administrator.slug, email: recipient.email, password: nextPassword });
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
