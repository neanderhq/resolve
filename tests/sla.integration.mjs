import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { migrate } from '../scripts/migrate.mjs';
import { fixtures, requireIsolatedDatabase } from '../scripts/fixtures.mjs';
import { closeDatabase, database, transaction } from '../lib/db.ts';
import { signIn } from '../lib/auth.ts';
import { mutate as submit, slaPolicyData, ticketData } from '../lib/resolve.ts';
import { mutate } from './ticket-actions.mjs';
import { refreshSla } from '../lib/sla.ts';
import { runAutomation } from '../lib/automation.ts';
import { receiveWebhook } from '../lib/mail-inbound.ts';
import { signEvent } from './mail-cases.mjs';

let fixture, sessions;
const replayTime = '2026-12-15T12:00:00Z';

function pinSlaClock(t) {
  let time = replayTime;
  const query = pg.Client.prototype.query;
  t.mock.method(pg.Client.prototype, 'query', function (sql, values, ...rest) {
    if (typeof sql === 'string' && sql.includes('AS event_id,clock_timestamp() AS time')) {
      return query.call(this, sql.replace('clock_timestamp()', '$3::timestamptz'), [...values, time], ...rest);
    }
    return query.call(this, sql, values, ...rest);
  });
  return instant => { time = instant; };
}

const policyInput = { name: 'Synthetic SLA', priority: '*', tier: '', response_minutes: '60', resolution_minutes: '120', timezone: 'UTC', weekly: JSON.stringify(Array.from({ length: 7 }, () => [[0, 1440]])), holidays: '[]' };
before(async () => {
  requireIsolatedDatabase();
  await database().query('CREATE SCHEMA sla_synthetic'); await closeDatabase();
  const url = new URL(process.env.DATABASE_URL); url.searchParams.set('options', '-csearch_path=sla_synthetic'); process.env.DATABASE_URL = url.href;
  await migrate(); await migrate(); fixture = await fixtures(); sessions = {};
  for (const key of ['admin', 'agent', 'manager', 'customer', 'outsideManager', 'otherAdmin', 'otherAgent', 'otherCustomer']) sessions[key] = await signIn({ ...fixture.users[key], password: fixture.password });
});
after(closeDatabase);

test('additive SLA migrations preserve existing records and known human replies without guessing old clocks', async () => {
  await transaction(async client => {
    await client.query('CREATE SCHEMA sla_legacy');
    await client.query('SET LOCAL search_path TO sla_legacy');
    const files = (await readdir(new URL('../migrations/', import.meta.url))).filter(name => name.endsWith('.sql')).sort();
    for (const name of files.filter(name => name < '007')) await client.query(await readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8'));
    const tenant = randomUUID(), customer = randomUUID(), staff = randomUUID(), ticket = randomUUID(), intake = randomUUID();
    await client.query("INSERT INTO businesses(id,slug,name) VALUES($1,'legacy-sla','Legacy synthetic workspace')", [tenant]);
    await client.query("INSERT INTO users(id,tenant_id,name,email,role) VALUES($1,$3,'Customer','customer@legacy.invalid','customer'),($2,$3,'Staff','staff@legacy.invalid','admin')", [customer, staff, tenant]);
    await client.query("INSERT INTO tickets(id,tenant_id,requester_id,subject) VALUES($1,$3,$4,'Existing customer request'),($2,$3,$4,'Staff-recorded intake')", [ticket, intake, tenant, customer]);
    for (const [destination, author, body, privateNote, time] of [[ticket, customer, 'Existing original request', false, '2026-11-20T09:00Z'], [ticket, staff, 'Existing private note', true, '2026-11-20T09:30Z'], [ticket, staff, 'Existing human response', false, '2026-11-20T10:00Z'], [intake, staff, 'Staff-recorded description, not response', false, '2026-11-20T09:00Z']]) await client.query('INSERT INTO messages(id,tenant_id,ticket_id,author_id,body,private,created_at) VALUES($1,$2,$3,$4,$5,$6,$7)', [randomUUID(), tenant, destination, author, body, privateNote, time]);
    const preserved = {};
    for (const table of ['businesses', 'users', 'tickets', 'messages']) preserved[table] = (await client.query(`SELECT * FROM ${table} ORDER BY id`)).rows;
    for (const name of files.filter(name => name >= '007')) await client.query(await readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8'));
    for (const table of Object.keys(preserved)) {
      const current = (await client.query(`SELECT * FROM ${table} ORDER BY id`)).rows;
      assert.deepEqual(current.map(record => Object.fromEntries(Object.keys(preserved[table][0]).map(key => [key, record[key]]))), preserved[table]);
    }
    const existing = await refreshSla(client, tenant, ticket);
    assert.equal(existing.responseAt, '2026-11-20T10:00:00.000Z'); assert.equal(existing.resolutionElapsed, 0);
    assert.equal((await refreshSla(client, tenant, intake)).responseAt, null);
  });
});

test('SLA policy authorization, scope selection, durable clocks and exactly-once response', async () => {
  for (const key of ['agent', 'manager', 'customer']) {
    await assert.rejects(submit(sessions[key], 'sla-policy', policyInput), error => error.status === 403);
    await assert.rejects(slaPolicyData(sessions[key]), error => error.status === 403);
  }
  await assert.rejects(submit(sessions.admin, 'sla-policy', { ...policyInput, group_id: fixture.groups.harbor }), error => error.status === 404);
  await assert.rejects(submit(sessions.admin, 'sla-policy', { ...policyInput, route_group_id: fixture.groups.harbor }), error => error.status === 404);
  await submit(sessions.admin, 'sla-policy', policyInput);
  const policy = (await slaPolicyData(sessions.admin)).policies[0];
  assert.equal((await slaPolicyData(sessions.otherAdmin)).policies.length, 0);
  await assert.rejects(submit(sessions.otherAdmin, 'sla-policy', { ...policyInput, id: policy.id, version: 1 }), error => error.status === 404);
  await assert.rejects(submit(sessions.admin, 'sla-policy', { ...policyInput, id: policy.id, version: 0 }), error => error.status === 409);
  const path = await submit(sessions.customer, 'create-ticket', { subject: 'Synthetic SLA conversation', body: 'Customer needs help' });
  const id = path.split('/').pop(), tenant = fixture.businesses.cedar;
  assert.equal((await ticketData(sessions.customer, id)).sla.policy.id, policy.id);
  await assert.rejects(ticketData(sessions.otherAgent, id), error => error.status === 404);
  await mutate(sessions.admin, 'assign', { ticket_id: id, group_id: fixture.groups.cedar, assignee_id: fixture.users.agent.id, priority: 'normal' });
  await mutate(sessions.agent, 'note', { ticket_id: id, body: 'Private notes do not stop response clocks.' });
  await database().query('INSERT INTO messages(id,tenant_id,ticket_id,author_id,body) VALUES($1,$2,$3,$4,$5)', [randomUUID(), tenant, id, fixture.users.agent.id, 'Synthetic automatic receipt; never marked human.']);
  assert.equal((await ticketData(sessions.agent, id)).sla.responseAt, null);
  await mutate(sessions.customer, 'reply', { ticket_id: id, body: 'A customer reply is not a staff response.' });
  assert.equal((await ticketData(sessions.customer, id)).sla.responseAt, null);
  const submission = randomUUID();
  await mutate(sessions.agent, 'reply', { ticket_id: id, submission_id: submission, body: 'First human public response.' });
  const first = (await ticketData(sessions.agent, id)).sla;
  assert.ok(first.responseAt);
  await mutate(sessions.agent, 'reply', { ticket_id: id, submission_id: submission, body: 'First human public response.' });
  assert.equal((await ticketData(sessions.agent, id)).sla.responseAt, first.responseAt);
  assert.equal((await database().query('SELECT count(*)::int count FROM sla_events WHERE ticket_id=$1 AND human_response', [id])).rows[0].count, 1);
  await mutate(sessions.agent, 'status', { ticket_id: id, status: 'pending_customer' });
  const paused = (await ticketData(sessions.agent, id)).sla;
  const future = await transaction(client => refreshSla(client, tenant, id, Date.now() + 86400000));
  assert.equal(future.resolutionElapsed, paused.resolutionElapsed);
  assert.equal(future.resolutionDue, null);
  await mutate(sessions.customer, 'reply', { ticket_id: id, body: 'Customer resumes the paused conversation.' });
  assert.equal((await ticketData(sessions.agent, id)).sla.paused, false);
  await mutate(sessions.agent, 'status', { ticket_id: id, status: 'resolved' });
  const resolved = (await ticketData(sessions.agent, id)).sla;
  await mutate(sessions.agent, 'status', { ticket_id: id, status: 'open' });
  const reopened = (await ticketData(sessions.agent, id)).sla;
  assert.ok(reopened.resolutionElapsed >= resolved.resolutionElapsed);
  assert.equal(reopened.responseAt, first.responseAt);
  await submit(sessions.admin, 'sla-policy', { ...policyInput, name: 'Tier policy', tier: 'gold', priority: 'high', response_minutes: '15' });
  await submit(sessions.admin, 'sla-policy', { ...policyInput, name: 'Group policy', group_id: fixture.groups.cedar, response_minutes: '30' });
  let data = await ticketData(sessions.admin, id);
  await submit(sessions.admin, 'sla-tier', { ticket_id: id, version: data.ticket.version, support_tier: 'gold' });
  await mutate(sessions.admin, 'assign', { ticket_id: id, group_id: fixture.groups.cedar, priority: 'high' });
  data = await ticketData(sessions.admin, id);
  assert.equal(data.sla.policy.name, 'Group policy');
  assert.ok(data.sla.resolutionElapsed >= reopened.resolutionElapsed);
  await mutate(sessions.admin, 'assign', { ticket_id: id, group_id: '', priority: 'high' });
  assert.equal((await ticketData(sessions.admin, id)).sla.policy.name, 'Tier policy');
  await assert.rejects(submit(sessions.customer, 'sla-tier', { ticket_id: id, version: data.ticket.version, support_tier: 'gold' }), error => error.status === 403);
  const staffCreated = (await submit(sessions.admin, 'create-ticket', { requester_id: fixture.users.customer.id, group_id: fixture.groups.cedar, subject: 'Synthetic staff intake is not a response', body: 'Staff recording the initial customer request.' })).split('/').pop();
  assert.equal((await ticketData(sessions.admin, staffCreated)).sla.responseAt, null);
});

test('authorized inbound mail creates SLA history, resumes pending clocks, and suppresses automatic/replayed mail', async () => {
  const names = ['RESEND_WEBHOOK_SECRET', 'RESEND_RECEIVING_DOMAIN', 'RESEND_INBOUND_ADDRESS', 'RESEND_INBOUND_TENANT_ID'];
  const saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
  process.env.RESEND_WEBHOOK_SECRET = 'whsec_' + Buffer.alloc(32, 5).toString('base64');
  process.env.RESEND_RECEIVING_DOMAIN = 'sla.example.invalid'; process.env.RESEND_INBOUND_ADDRESS = 'support@sla.example.invalid'; process.env.RESEND_INBOUND_TENANT_ID = fixture.businesses.cedar;
  try {
    let incoming = { id: randomUUID(), from: fixture.users.customer.email, to: ['support@sla.example.invalid'], subject: 'Synthetic inbound SLA', text: 'Authorized inbound request', headers: {}, authentication: { dmarc: 'pass' }, files: [] };
    const deliver = async mail => {
      const raw = JSON.stringify({ type: 'email.received', created_at: new Date().toISOString(), data: { email_id: mail.id } });
      const headers = signEvent(raw, process.env.RESEND_WEBHOOK_SECRET);
      return { result: await receiveWebhook(raw, headers, async () => mail), raw, headers };
    };
    const created = await deliver(incoming); assert.equal(created.result, 'imported');
    const id = (await database().query('SELECT id FROM tickets WHERE subject=$1', [incoming.subject])).rows[0].id;
    const initial = await ticketData(sessions.admin, id); assert.ok(initial.sla.policy); assert.equal(initial.sla.responseAt, null);
    const route = 'a'.repeat(48);
    await database().query('INSERT INTO mail_reply_routes(tenant_id,ticket_id,recipient_id,token) VALUES($1,$2,$3,$4)', [fixture.businesses.cedar, id, fixture.users.customer.id, route]);
    await mutate(sessions.admin, 'status', { ticket_id: id, status: 'pending_customer' });
    incoming = { ...incoming, id: randomUUID(), to: [`reply+${route}@sla.example.invalid`], text: 'Customer inbound resumes SLA' };
    const reply = await deliver(incoming); assert.equal(reply.result, 'imported');
    const resumed = await ticketData(sessions.admin, id); assert.equal(resumed.sla.paused, false); assert.equal(resumed.sla.responseAt, null);
    const count = (await database().query('SELECT count(*)::int count FROM sla_events WHERE ticket_id=$1', [id])).rows[0].count;
    assert.equal(await receiveWebhook(reply.raw, reply.headers, async () => assert.fail('Replay must not retrieve mail')), 'duplicate');
    assert.equal((await deliver({ ...incoming, id: randomUUID(), headers: { 'auto-submitted': 'auto-replied' } })).result, 'suppressed-automatic');
    assert.equal((await database().query('SELECT count(*)::int count FROM sla_events WHERE ticket_id=$1', [id])).rows[0].count, count);
    assert.equal((await deliver({ ...incoming, id: randomUUID(), from: fixture.users.otherCustomer.email })).result, 'triage');
    assert.equal((await ticketData(sessions.admin, id)).sla.responseAt, null);
  } finally { for (const name of names) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; } }
});

test('local automation uses active-agent round robin, raises breached priority once and keeps reminders private and episode-safe', async () => {
  const tenant = fixture.businesses.cedar, group = fixture.groups.cedar;
  const settings = { ...policyInput, name: 'Synthetic automation', tier: 'automation', route_group_id: group, escalation_priority: 'urgent', followup_minutes: '1', closure_reminder_minutes: '1' };
  await submit(sessions.admin, 'sla-policy', settings);
  await submit(sessions.admin, 'sla-policy', { ...settings, name: 'Synthetic grouped automation', group_id: group });
  await database().query('INSERT INTO group_members(tenant_id,group_id,user_id) VALUES($1,$2,$3)', [tenant, group, fixture.users.outsideAgent.id]);
  const inactive = randomUUID();
  await database().query("INSERT INTO users(id,tenant_id,name,email,role,active) VALUES($1,$2,'Inactive synthetic agent','inactive-route@example.invalid','agent',false)", [inactive, tenant]);
  await database().query('INSERT INTO group_members(tenant_id,group_id,user_id) VALUES($1,$2,$3)', [tenant, group, inactive]);
  const ids = [];
  for (const subject of ['Synthetic route one', 'Synthetic route two']) {
    const id = (await submit(sessions.customer, 'create-ticket', { subject, body: 'Route this synthetic customer request' })).split('/').pop();
    const data = await ticketData(sessions.admin, id);
    await submit(sessions.admin, 'sla-tier', { ticket_id: id, version: data.ticket.version, support_tier: 'automation' });
    await database().query("UPDATE sla_events SET occurred_at=occurred_at-interval '3 hours' WHERE ticket_id=$1", [id]);
    ids.push(id);
  }
  await Promise.all([runAutomation(), runAutomation()]);
  const routed = (await database().query('SELECT id,group_id,assignee_id,priority FROM tickets WHERE id=ANY($1::uuid[]) ORDER BY id', [ids])).rows;
  assert.equal(new Set(routed.map(ticket => ticket.assignee_id)).size, 2);
  for (const ticket of routed) { assert.equal(ticket.group_id, group); assert.equal(ticket.priority, 'urgent'); assert.ok([fixture.users.agent.id, fixture.users.outsideAgent.id].includes(ticket.assignee_id)); }
  assert.equal((await database().query('SELECT count(*)::int count FROM automation_actions WHERE ticket_id=ANY($1::uuid[])', [ids])).rows[0].count, 4);
  await runAutomation();
  assert.equal((await database().query('SELECT count(*)::int count FROM automation_actions WHERE ticket_id=ANY($1::uuid[])', [ids])).rows[0].count, 4);
  const id = ids[0];
  await mutate(sessions.admin, 'status', { ticket_id: id, status: 'pending_customer' });
  await database().query("UPDATE sla_events SET occurred_at=occurred_at-interval '2 minutes' WHERE id=(SELECT max(id) FROM sla_events WHERE ticket_id=$1)", [id]);
  await Promise.all([runAutomation(), runAutomation()]);
  assert.equal((await database().query("SELECT count(*)::int count FROM automation_actions WHERE ticket_id=$1 AND kind='followup'", [id])).rows[0].count, 1);
  await mutate(sessions.admin, 'status', { ticket_id: id, status: 'resolved' });
  await database().query("UPDATE sla_events SET occurred_at=occurred_at-interval '1 minute' WHERE id=(SELECT max(id) FROM sla_events WHERE ticket_id=$1)", [id]);
  await runAutomation(); await runAutomation();
  assert.equal((await database().query("SELECT count(*)::int count FROM automation_actions WHERE ticket_id=$1 AND kind='closure-reminder'", [id])).rows[0].count, 1);
  assert.equal((await ticketData(sessions.customer, id)).automation.length, 0);
  assert.ok((await ticketData(sessions.agent, id)).automation.length > 0);
  await assert.rejects(ticketData(sessions.otherAgent, id), error => error.status === 404);
  await mutate(sessions.admin, 'status', { ticket_id: id, status: 'open' });
  await mutate(sessions.admin, 'status', { ticket_id: id, status: 'pending_customer' });
  await database().query("UPDATE sla_events SET occurred_at=occurred_at-interval '2 minutes' WHERE id=(SELECT max(id) FROM sla_events WHERE ticket_id=$1)", [id]);
  await runAutomation();
  assert.equal((await database().query("SELECT count(*)::int count FROM automation_actions WHERE ticket_id=$1 AND kind='followup'", [id])).rows[0].count, 2);
  await mutate(sessions.admin, 'status', { ticket_id: id, status: 'open' });
  await runAutomation();
  assert.equal((await database().query("SELECT count(*)::int count FROM automation_actions WHERE ticket_id=$1 AND kind='followup'", [id])).rows[0].count, 2);
  const denied = spawnSync(process.execPath, ['scripts/run-automation.mjs'], { encoding: 'utf8' });
  assert.equal(denied.status, 1); assert.match(denied.stderr, /Explicit --confirm-automation/);
  const confirmed = spawnSync(process.execPath, ['scripts/run-automation.mjs', '--confirm-automation'], { encoding: 'utf8' });
  assert.equal(confirmed.status, 0); assert.ok(JSON.parse(confirmed.stdout).processed > 0);
});

test('ticket follow-ups use an explicit time offset, run once without an SLA policy, and stay private', async t => {
  const tenant = fixture.businesses.harbor;
  const create = async subject => (await submit(sessions.otherAdmin, 'create-ticket', {
    subject, body: 'Fictional internal follow-up fixture', requester_id: fixture.users.otherCustomer.id, group_id: fixture.groups.harbor,
  })).split('/').pop();
  const finance = await create('Fictional Finance follow-up');
  const cancelled = await create('Fictional cancelled Finance follow-up');
  assert.equal((await ticketData(sessions.otherAgent, finance)).sla.policy, null);

  const settings = {
    actor_id: fixture.users.otherAgent.id, followup_revision: '', due_local: '2030-03-10T11:30', utc_offset: '-04:00', reminder: 'day-before',
  };
  const save = (id, change = {}) => submit(sessions.otherAgent, 'save-followup', { ...settings, ticket_id: id, ...change });
  await assert.rejects(save(finance, { due_local: '2030-02-30T11:30' }), error => error.status === 400);
  await assert.rejects(save(finance, { utc_offset: '+14:01' }), error => error.status === 400);
  await save(finance);
  await save(cancelled);
  const { followup } = await ticketData(sessions.otherAgent, finance);
  assert.equal(followup.due_at.toISOString(), '2030-03-10T15:30:00.000Z');
  assert.equal(followup.utc_offset_minutes, -240);
  await save(finance, { followup_revision: followup.revision });
  assert.equal((await ticketData(sessions.otherAgent, finance)).followup.revision, followup.revision);
  await assert.rejects(submit(sessions.otherCustomer, 'save-followup', { ...settings, actor_id: fixture.users.otherCustomer.id, ticket_id: finance }), error => error.status === 403);
  await assert.rejects(submit(sessions.admin, 'cancel-followup', { actor_id: fixture.users.admin.id, ticket_id: finance, followup_revision: followup.revision }), error => error.status === 404);
  const cancelFields = { actor_id: settings.actor_id, ticket_id: cancelled };
  await assert.rejects(submit(sessions.otherAgent, 'cancel-followup', { ...cancelFields, followup_revision: '' }), error => error.status === 409);
  await submit(sessions.otherAgent, 'cancel-followup', {
    ...cancelFields, followup_revision: (await ticketData(sessions.otherAgent, cancelled)).followup.revision,
  });

  let clock = '2030-03-09T15:29:59.999Z';
  const query = pg.Client.prototype.query;
  t.mock.method(pg.Client.prototype, 'query', function (sql, ...args) {
    if (sql === 'SELECT clock_timestamp() time') return query.call(this, 'SELECT $1::timestamptz time', [clock]);
    return query.call(this, sql, ...args);
  });
  assert.equal((await runAutomation(100, tenant)).actions, 0);
  clock = '2030-03-09T15:30:00.000Z';
  const ticks = await Promise.all([runAutomation(100, tenant), runAutomation(100, tenant)]);
  assert.equal(ticks[0].actions + ticks[1].actions, 1);
  await save(finance, { followup_revision: followup.revision, due_local: '2030-03-10T10:30', utc_offset: '-05:00' });
  assert.equal((await runAutomation(100, tenant)).actions, 0);
  const financeStaff = await ticketData(sessions.otherAgent, finance);
  assert.equal(financeStaff.followup.utc_offset_minutes, -300);
  assert.deepEqual(financeStaff.automation.map(action => action.kind), ['followup']);
  assert.equal(financeStaff.messages.length, 1);
  assert.equal(financeStaff.deliveries.length, 0);
  const financeCustomer = await ticketData(sessions.otherCustomer, finance);
  assert.equal(financeCustomer.followup, null);
  assert.equal(financeCustomer.automation.length, 0);
  assert.equal(financeCustomer.messages.length, 1);
  const cancelledStaff = await ticketData(sessions.otherAgent, cancelled);
  assert.equal(cancelledStaff.followup.due_at, null);
  assert.equal(cancelledStaff.automation.length, 0);
});

test('Pending Customer preserves its SLA state when authorized staff save a separate follow-up date', async () => {
  const id = (await submit(sessions.admin, 'create-ticket', {
    subject: 'Fictional Pending Customer follow-up', body: 'Fictional case fixture', requester_id: fixture.users.customer.id, group_id: fixture.groups.cedar,
  })).split('/').pop();
  await mutate(sessions.admin, 'status', { ticket_id: id, status: 'pending_customer' });
  const before = await ticketData(sessions.manager, id);
  assert.ok(before.sla.policy && before.sla.paused);
  const eventCount = async () => (await database().query('SELECT count(*)::int AS total FROM sla_events WHERE ticket_id=$1', [id])).rows[0].total;
  const events = await eventCount();
  const fields = { ticket_id: id, actor_id: fixture.users.manager.id, followup_revision: '', due_local: '2030-11-03T01:30', utc_offset: '-05:00', reminder: 'none' };
  await assert.rejects(ticketData(sessions.outsideManager, id), error => error.status === 404);
  await assert.rejects(submit(sessions.outsideManager, 'save-followup', { ...fields, actor_id: fixture.users.outsideManager.id }), error => error.status === 404);
  await submit(sessions.manager, 'save-followup', fields);
  const after = await ticketData(sessions.manager, id);
  assert.equal(after.ticket.status, 'pending_customer');
  assert.equal(after.followup.due_at.toISOString(), '2030-11-03T06:30:00.000Z');
  assert.equal(after.followup.remind_day_before, false);
  assert.deepEqual({ ...after.sla, asOf: null }, { ...before.sla, asOf: null });
  assert.equal(await eventCount(), events);
});

test('breaches are permanent and duplicate-safe after policy relaxation, restart and replay', async () => {
  const path = await submit(sessions.customer, 'create-ticket', { subject: 'Synthetic overdue SLA', body: 'Customer needs help' });
  const id = path.split('/').pop(), tenant = fixture.businesses.cedar;
  const origin = Date.now() - 3 * 3600000;
  await database().query('UPDATE sla_events SET occurred_at=$1 WHERE tenant_id=$2 AND ticket_id=$3', [new Date(origin), tenant, id]);
  const breached = (await ticketData(sessions.admin, id)).sla;
  assert.equal(breached.breaches.length, 2);
  const policy = (await slaPolicyData(sessions.admin)).policies.find(item => item.name === policyInput.name);
  await submit(sessions.admin, 'sla-policy', { ...policyInput, id: policy.id, version: policy.version, response_minutes: '480', resolution_minutes: '960' });
  await mutate(sessions.admin, 'assign', { ticket_id: id, priority: 'urgent', group_id: '' });
  await mutate(sessions.admin, 'status', { ticket_id: id, status: 'resolved' });
  await mutate(sessions.admin, 'status', { ticket_id: id, status: 'open' });
  await closeDatabase();
  const replayed = (await ticketData(sessions.admin, id)).sla;
  assert.deepEqual(replayed.breaches, breached.breaches);
  assert.ok(replayed.resolutionElapsed >= breached.resolutionElapsed);
  assert.equal((await database().query('SELECT count(*)::int count FROM sla_breaches WHERE ticket_id=$1', [id])).rows[0].count, 2);
  await ticketData(sessions.admin, id);
  assert.equal((await database().query('SELECT count(*)::int count FROM sla_breaches WHERE ticket_id=$1', [id])).rows[0].count, 2);
});

test('automation rechecks the policy after escalation instead of issuing a stale follow-up', async () => {
  await submit(sessions.admin, 'sla-policy', { ...policyInput, name: 'Synthetic normal escalation', tier: 'stale-rules', priority: 'normal', response_minutes: '1', resolution_minutes: '2', escalation_priority: 'urgent', followup_minutes: '1' });
  await submit(sessions.admin, 'sla-policy', { ...policyInput, name: 'Synthetic urgent policy without reminders', tier: 'stale-rules', priority: 'urgent' });
  const id = (await submit(sessions.customer, 'create-ticket', { subject: 'Synthetic stale rule prevention', body: 'Customer request' })).split('/').pop();
  const data = await ticketData(sessions.admin, id);
  await submit(sessions.admin, 'sla-tier', { ticket_id: id, version: data.ticket.version, support_tier: 'stale-rules' });
  await database().query("UPDATE sla_events SET occurred_at=occurred_at-interval '10 minutes' WHERE ticket_id=$1", [id]);
  await mutate(sessions.admin, 'status', { ticket_id: id, status: 'pending_customer' });
  await database().query("UPDATE sla_events SET occurred_at=occurred_at-interval '2 minutes' WHERE id=(SELECT max(id) FROM sla_events WHERE ticket_id=$1)", [id]);
  await runAutomation(); await runAutomation();
  assert.equal((await ticketData(sessions.admin, id)).ticket.priority, 'urgent');
  assert.equal((await database().query("SELECT count(*)::int count FROM automation_actions WHERE ticket_id=$1 AND kind='escalation'", [id])).rows[0].count, 1);
  assert.equal((await database().query("SELECT count(*)::int count FROM automation_actions WHERE ticket_id=$1 AND kind='followup'", [id])).rows[0].count, 0);
});

test('cold customer ticket reads bound calendar work and preserve long SLA deadlines', async t => {
  pinSlaClock(t);
  const tenant = fixture.businesses.cedar;
  const policy = (await slaPolicyData(sessions.admin)).policies.find(item => item.name === policyInput.name);
  const formatToParts = Intl.DateTimeFormat.prototype.formatToParts;
  const probeBudget = 4000;
  // These zones have the same rules for the fixture dates. Each read starts
  // with a different zone so earlier reads cannot warm its forecast.
  for (const timezone of ['America/New_York', 'America/Detroit', 'America/Toronto']) {
    const path = await submit(sessions.customer, 'create-ticket', { subject: 'Synthetic service targets', body: 'Customer requests help.' });
    const id = path.split('/').pop();
    const calendar = {
      ...policy, timezone, weekly: [[[60, 240]], [], [], [], [], [], []],
      holidays: ['2025-03-09', '2025-12-28'], response_minutes: 31520, resolution_minutes: 43255
    };
    const snapshot = { status: 'new', merged: false, policy: calendar };
    await database().query('UPDATE sla_events SET occurred_at=$1,snapshot=$2 WHERE tenant_id=$3 AND ticket_id=$4',
      [new Date('2024-10-20T05:00:00Z'), snapshot, tenant, id]);

    let probes = 0;
    const probe = t.mock.method(Intl.DateTimeFormat.prototype, 'formatToParts', function (instant) {
      assert.ok(++probes <= probeBudget, 'Calendar exceeded the per-read timezone probe budget');
      return formatToParts.call(this, instant);
    });
    try {
      const { sla } = await ticketData(sessions.customer, id);
      assert.equal(sla.responseDue, '2028-03-05T07:20:00.000Z');
      assert.equal(sla.resolutionDue, '2029-06-03T07:55:00.000Z');
    } finally {
      probe.mock.restore();
    }
  }
});

async function makeLongSlaHistory(timezone) {
  const tenant = fixture.businesses.cedar;
  const policy = (await slaPolicyData(sessions.admin)).policies.find(item => item.name === policyInput.name);
  const id = (await submit(sessions.customer, 'create-ticket', { subject: 'Synthetic SLA history', body: 'Service target history.' })).split('/').pop();
  const calendar = {
    ...policy, timezone, weekly: [[[60, 240]], [], [], [], [], [], []],
    holidays: ['2025-03-09', '2025-12-28'], response_minutes: 31520, resolution_minutes: 43255
  };
  const snapshot = { status: 'open', merged: false, policy: calendar };
  const origin = '2024-10-20T05:00:00Z';
  await database().query('UPDATE sla_events SET occurred_at=$1,snapshot=$2 WHERE tenant_id=$3 AND ticket_id=$4',
    [origin, snapshot, tenant, id]);
  // History and forecasts each fit independently, but together exceed the request limit.
  await database().query(`INSERT INTO sla_events(tenant_id,ticket_id,occurred_at,snapshot)
    SELECT $1,$2,$3,$4 FROM generate_series(1,650)`, [tenant, id, origin, snapshot]);
  return { tenant, id, snapshot };
}

async function waitForSla(tenant, id, ready) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const result = await database().query('SELECT state FROM ticket_sla WHERE tenant_id=$1 AND ticket_id=$2', [tenant, id]);
    const state = result.rows[0]?.state;
    if (state && ready(state)) return state;
    await delay(50);
  }
  assert.fail('The deferred customer SLA did not finish');
}

test('customer reads share one SLA budget and finish deferred deadlines and breaches with scheduled checks disabled', async t => {
  const advanceClock = pinSlaClock(t);
  const { tenant, id, snapshot } = await makeLongSlaHistory('America/Indiana/Indianapolis');
  assert.equal((await ticketData(sessions.customer, id)).sla, null);
  const initial = await waitForSla(tenant, id, state => Boolean(state.responseDue));
  const { sla } = await ticketData(sessions.customer, id);
  assert.ok(sla.asOf);
  assert.equal(sla.responseDue, '2028-03-05T07:20:00.000Z');
  assert.equal(sla.resolutionDue, '2029-06-03T07:55:00.000Z');

  advanceClock('2026-12-15T12:00:30Z');
  await ticketData(sessions.customer, id);
  const throttled = (await database().query('SELECT calculated_at,replay_pending FROM ticket_sla WHERE tenant_id=$1 AND ticket_id=$2', [tenant, id])).rows[0];
  assert.equal(throttled.calculated_at.toISOString(), sla.asOf);
  assert.equal(throttled.replay_pending, false);

  advanceClock('2026-12-20T07:00:00Z');
  await ticketData(sessions.customer, id);
  const later = await waitForSla(tenant, id, state => state.resolutionElapsed > initial.resolutionElapsed);
  assert.equal(later.responseElapsed - initial.responseElapsed, 60 * 60000);
  assert.equal(later.resolutionElapsed - initial.resolutionElapsed, 60 * 60000);
  assert.equal(later.responseDue, sla.responseDue);
  assert.equal(later.resolutionDue, sla.resolutionDue);
  assert.deepEqual(later.breaches, []);

  advanceClock('2029-06-03T07:54:50Z');
  await ticketData(sessions.customer, id);
  await waitForSla(tenant, id, state => state.breaches?.length === 1);

  // Crossing the resolution deadline wakes the worker within the throttle window.
  advanceClock('2029-06-03T07:55:10Z');
  await ticketData(sessions.customer, id);
  await waitForSla(tenant, id, state => state.breaches?.length === 2);
  const { sla: refreshed } = await ticketData(sessions.customer, id);
  assert.deepEqual(refreshed.breaches, [
    { metric: 'response', breached_at: sla.responseDue, policy_id: snapshot.policy.id },
    { metric: 'resolution', breached_at: sla.resolutionDue, policy_id: snapshot.policy.id }
  ]);
  advanceClock('2029-06-03T07:59:00Z');
  await ticketData(sessions.customer, id);
  const breached = await waitForSla(tenant, id, state => state.resolutionElapsed > refreshed.resolutionElapsed);
  assert.equal(breached.responseElapsed - refreshed.responseElapsed, 230_000);
  assert.equal(breached.resolutionElapsed - refreshed.resolutionElapsed, 230_000);
  assert.deepEqual(breached.breaches, refreshed.breaches);
  assert.equal((await database().query('SELECT count(*)::int AS count FROM sla_breaches WHERE tenant_id=$1 AND ticket_id=$2', [tenant, id])).rows[0].count, 2);
  assert.equal((await database().query('SELECT count(*)::int AS count FROM automation_actions WHERE tenant_id=$1 AND ticket_id=$2', [tenant, id])).rows[0].count, 0);
});

test('the first customer detail read returns during automation replay, and a changed head invalidates that replay', async t => {
  pinSlaClock(t);
  const { tenant, id, snapshot } = await makeLongSlaHistory('America/Indiana/Indianapolis');
  // Pause the first history query in automation after it has captured the head.
  // Pause the SLA-only worker separately so its result cannot mask a stale save.
  const entered = Promise.withResolvers();
  const allowAutomation = Promise.withResolvers();
  const allowDeferred = Promise.withResolvers();
  const query = database().query;
  let automationReplayStarted = false;
  t.mock.method(database(), 'query', async function (sql, values) {
    if (sql.includes('SELECT id,occurred_at,snapshot,human_response FROM sla_events') && values[1] === id) {
      if (!automationReplayStarted) {
        automationReplayStarted = true;
        entered.resolve();
        await allowAutomation.promise;
      } else if (values[2] === '0') {
        await allowDeferred.promise;
      }
    }
    return query.call(this, sql, values);
  });
  // Keep this ticket first and make sure its first detail read has no deferral.
  await database().query('DELETE FROM ticket_sla WHERE tenant_id=$1 AND ticket_id=$2', [tenant, id]);
  const automation = runAutomation(100, tenant);
  const timedOut = new AbortController();
  const deadline = delay(5000, null, { signal: timedOut.signal }).then(() => assert.fail('Customer detail was blocked by SLA replay'));
  try {
    await Promise.race([entered.promise, deadline]);
    assert.equal((await Promise.race([ticketData(sessions.customer, id), deadline])).sla, null);

    const changed = { ...snapshot, policy: { ...snapshot.policy, response_minutes: 10, resolution_minutes: 20 } };
    await database().query('INSERT INTO sla_events(tenant_id,ticket_id,occurred_at,snapshot) VALUES($1,$2,$3,$4)',
      [tenant, id, '2024-10-20T05:30:00.000Z', changed]);
    allowAutomation.resolve();
    await Promise.race([automation, deadline]);
    const { state } = (await database().query('SELECT state FROM ticket_sla WHERE tenant_id=$1 AND ticket_id=$2', [tenant, id])).rows[0];
    assert.deepEqual(state, { checkpoint: { deferred: true, eventId: null } });
  } finally {
    timedOut.abort();
    allowAutomation.resolve();
    allowDeferred.resolve();
    await automation;
  }
  await waitForSla(tenant, id, state => state.breaches?.length === 2);
});

test('ticket mutations persist breaches beyond one deferred batch without another visit', { timeout: 30000 }, async t => {
  const advanceClock = pinSlaClock(t);
  advanceClock(new Date(Date.now() + 3600000).toISOString());
  const tenant = fixture.businesses.cedar;
  const policy = (await slaPolicyData(sessions.admin)).policies.find(item => item.name === policyInput.name);
  const origin = Date.now() - 2 * 86400000;
  const snapshot = { status: 'open', merged: false, policy };
  const ids = [];
  for (let i = 0; i < 34; i++) {
    const path = await submit(sessions.customer, 'create-ticket', { subject: 'Synthetic replay backlog', body: 'Service target history.' });
    const id = path.split('/').pop();
    ids.push(id);
    await database().query('UPDATE sla_events SET occurred_at=$1,snapshot=$2 WHERE tenant_id=$3 AND ticket_id=$4',
      [new Date(origin), snapshot, tenant, id]);
    await database().query(`INSERT INTO sla_events(tenant_id,ticket_id,occurred_at,snapshot)
      SELECT $1,$2,$3,$4 FROM generate_series(1,1100)`, [tenant, id, new Date(origin), snapshot]);
  }

  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const query = database().query;
  const probe = t.mock.method(database(), 'query', async function (sql, values) {
    if (sql.includes('SELECT id,occurred_at,snapshot,human_response FROM sla_events') && values[1] === ids[0]) {
      entered.resolve();
      await release.promise;
    }
    return query.call(this, sql, values);
  });
  const deadline = new AbortController();
  try {
    await mutate(sessions.admin, 'status', { ticket_id: ids[0], status: 'pending_customer' });
    await Promise.race([entered.promise, delay(5000, null, { signal: deadline.signal }).then(() => assert.fail('Deferred SLA replay did not start'))]);
    for (const id of ids.slice(1)) await mutate(sessions.admin, 'status', { ticket_id: id, status: 'pending_customer' });
    const { rowCount } = await database().query('SELECT 1 FROM sla_breaches WHERE tenant_id=$1 AND ticket_id=ANY($2::uuid[])', [tenant, ids]);
    assert.equal(rowCount, 0);
  } finally {
    deadline.abort();
    release.resolve();
    probe.mock.restore();
  }

  // Observe persistence directly so the test cannot wake a missed replay.
  for (const id of ids) {
    const state = await waitForSla(tenant, id, state => state.paused && state.breaches?.length === 2);
    assert.deepEqual(state.breaches, ['response', 'resolution'].map(metric => ({
      metric, policy_id: policy.id, breached_at: new Date(origin + policy[`${metric}_minutes`] * 60000).toISOString()
    })));
  }
  const { rows } = await database().query(`SELECT ticket_id,metric,count(*)::int AS count FROM sla_breaches
    WHERE tenant_id=$1 AND ticket_id=ANY($2::uuid[]) GROUP BY ticket_id,metric`, [tenant, ids]);
  assert.equal(rows.length, 2 * ids.length);
  assert.ok(rows.every(row => row.count === 1));
  assert.equal((await database().query('SELECT 1 FROM automation_actions WHERE tenant_id=$1 AND ticket_id=ANY($2::uuid[])', [tenant, ids])).rowCount, 0);
});
