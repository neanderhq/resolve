import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomUUID, randomBytes, createHmac } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { NextRequest } from 'next/server.js';
import pg from 'pg';
import * as exportRoute from '../app/api/reports/export/route.ts';
import { migrate } from '../scripts/migrate.mjs';
import { fixtures, requireIsolatedDatabase } from '../scripts/fixtures.mjs';
import { database, closeDatabase, transaction } from '../lib/db.ts';
import { signIn, resetPassword } from '../lib/auth.ts';
import { digest, SESSION_COOKIE } from '../lib/security.ts';
import { authorized, mutate, ticketData, workspaceData } from '../lib/resolve.ts';
import { reportData, reportExport, reportSlaWorkLimit } from '../lib/reports.ts';
import { operationsData } from '../lib/operations.ts';
import { uploadFile, downloadFile } from '../lib/files.ts';
import { dispatchMail } from '../lib/mail-outbox.ts';
import { runAutomation } from '../lib/automation.ts';
import { receiveWebhook } from '../lib/mail-inbound.ts';

let fixture, sessions;
const tickets = {}, now = Date.now(), rejected = (promise, status) => assert.rejects(promise, error => error.status === status);
const send = (key, operation, input) => mutate(sessions[key], operation, { actor_id: fixture.users[key].id, ...input });
const countReportExports = async () => (await database().query(`SELECT count(*)::int AS count FROM operation_events
  WHERE tenant_id=$1 AND kind='report-export'`, [fixture.businesses.cedar])).rows[0].count;
/** Like the app does it: whoever leaves the group is also taken off its tickets. */
async function leaveGroup(client) {
  const membership = [fixture.businesses.cedar, fixture.groups.cedar, fixture.users.agent.id];
  assert.equal((await client.query('DELETE FROM group_members WHERE tenant_id=$1 AND group_id=$2 AND user_id=$3', membership)).rowCount, 1);
  const { rows } = await client.query('UPDATE tickets SET assignee_id=NULL WHERE tenant_id=$1 AND group_id=$2 AND assignee_id=$3 RETURNING id', membership);
  return async () => {
    await database().query('INSERT INTO group_members VALUES($1,$2,$3)', membership);
    await database().query('UPDATE tickets SET assignee_id=$2 WHERE id=ANY($1)', [rows.map(row => row.id), membership[2]]);
  };
}
function exportResponse(kind) {
  const url = new URL(`/api/reports/export?kind=${kind}`, process.env.APP_ORIGIN);
  const headers = { cookie: `${SESSION_COOKIE}=${sessions.agent}`, origin: url.origin };
  return exportRoute.POST(new NextRequest(url, { method: 'POST', headers }));
}

async function assertOversizedReport() {
  const initialAudits = await countReportExports();
  const view = await reportData(sessions.agent);
  assert.match(view.oversized, /SLA history work limit/);
  assert.equal(view.total, undefined);
  for (const kind of ['tickets', 'summary']) {
    const response = await exportResponse(kind);
    assert.equal(response.status, 413);
    assert.equal(response.headers.get('content-type'), 'application/json');
    assert.deepEqual(await response.json(), { error: view.oversized });
  }
  assert.equal(await countReportExports(), initialAudits);
}

before(async () => {
  requireIsolatedDatabase();
  await database().query('CREATE SCHEMA operations_synthetic'); await closeDatabase();
  const url = new URL(process.env.DATABASE_URL); url.searchParams.set('options', '-csearch_path=operations_synthetic'); process.env.DATABASE_URL = url.href;
  await migrate(); await migrate(); fixture = await fixtures(); sessions = {};
  for (const key of ['admin', 'manager', 'agent', 'outsideAgent', 'customer', 'otherAdmin', 'otherCustomer']) sessions[key] = await signIn({ ...fixture.users[key], password: fixture.password });
  for (const [name, age, status, group] of [['fresh', 0.2, 'open', 'cedar'], ['waiting', 2, 'pending_customer', 'cedar'], ['done', 10, 'resolved', 'cedar'], ['old', 40, 'closed', 'restricted'], ['hidden', 50, 'open', 'restricted']]) {
    const id = randomUUID(); tickets[name] = id;
    const created = new Date(now - age * 86400000), resolved = ['resolved', 'closed'].includes(status) ? new Date(created.getTime() + (name === 'done' ? 120 : 240) * 60000) : null;
    await database().query('INSERT INTO tickets(id,tenant_id,requester_id,group_id,assignee_id,subject,status,created_at,resolved_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)', [id, fixture.businesses.cedar, fixture.users.customer.id, fixture.groups[group], name === 'waiting' ? null : fixture.users[group === 'cedar' ? 'agent' : 'outsideAgent'].id, name === 'fresh' ? '=HYPERLINK("unsafe")' : `Report ${name}`, status, created, resolved]);
  }
  tickets.foreign = randomUUID();
  await database().query("INSERT INTO tickets(id,tenant_id,requester_id,subject) VALUES($1,$2,$3,'Foreign secret report')", [tickets.foreign, fixture.businesses.harbor, fixture.users.otherCustomer.id]);
  for (const [name, minutes] of [['fresh', 30], ['done', 60], ['hidden', 1]]) {
    await database().query('INSERT INTO messages(id,tenant_id,ticket_id,author_id,body,human_response,created_at) SELECT gen_random_uuid(),tenant_id,id,$2,\'Human reply\',true,created_at+$3*interval \'1 minute\' FROM tickets WHERE id=$1', [tickets[name], fixture.users.admin.id, minutes]);
  }
  await database().query("INSERT INTO messages(id,tenant_id,ticket_id,author_id,body,private) VALUES(gen_random_uuid(),$1,$2,$3,'Private intake is not first response',true)", [fixture.businesses.cedar, tickets.waiting, fixture.users.admin.id]);
  for (const [cycle, rating] of [[1, 5], [2, 1]]) await database().query("INSERT INTO satisfaction_invitations(id,tenant_id,ticket_id,requester_id,cycle,rating,answered_at) VALUES(gen_random_uuid(),$1,$2,$3,$4,$5,now())", [fixture.businesses.cedar, tickets.fresh, fixture.users.customer.id, cycle, rating]);
  await database().query('INSERT INTO satisfaction_invitations(id,tenant_id,ticket_id,requester_id,cycle) VALUES(gen_random_uuid(),$1,$2,$3,1)', [fixture.businesses.cedar, tickets.done, fixture.users.customer.id]);
  for (const status of ['resolved', 'open']) await database().query('INSERT INTO sla_events(tenant_id,ticket_id,snapshot) VALUES($1,$2,$3)', [fixture.businesses.cedar, tickets.fresh, { status, merged: false, policy: null }]);
});
after(closeDatabase);

test('reports scope tickets before aggregates and reconcile counts, age, workload, minutes, reopens and satisfaction', async () => {
  const data = await reportData(sessions.agent);
  assert.equal(data.total, 3); assert.equal(data.backlog, 2); assert.deepEqual(data.aging, [1, 1, 0, 0]);
  assert.equal(data.workload.find(item => item.id === fixture.users.agent.id).count, 1);
  assert.deepEqual(data.response, { count: 2, total_minutes: 90, mean_minutes: 45 });
  assert.deepEqual(data.resolution, { count: 1, total_minutes: 120, mean_minutes: 120 });
  assert.equal(data.reopens, 1); assert.deepEqual(data.satisfaction, { invited: 3, answered: 2, rating_sum: 6, positive: 1, mean: 3 });
  // The hidden tickets are 40 and 50 days old: they are in the administrator's weeks only.
  const created = (await reportData(sessions.admin)).trends.created.map(week => week.count);
  assert.equal(data.trends.created.reduce((sum, week) => sum + week.count, 0), 3); assert.equal(created.reduce((sum, count) => sum + count, 0), 5);
  assert.deepEqual([data.trends.created.slice(0, 6), data.trends.resolution.slice(0, 6)].map(weeks => weeks.some(week => week.count)), [false, false]);
  assert.equal(data.trends.satisfaction.at(-1).mean, 3); assert.equal(data.trends.satisfaction[0].mean, null);
  assert.equal(data.trends.response.reduce((sum, week) => sum + week.count * (week.mean ?? 0), 0), 90);
  assert.equal(data.sla.eligible, 0);
  const admin = await reportData(sessions.admin); assert.equal(admin.total, 5); assert.equal(admin.backlog, 3); assert.deepEqual(admin.aging, [1, 1, 0, 1]);
  assert.deepEqual(admin.resolution, { count: 2, total_minutes: 360, mean_minutes: 180 });
  assert.equal((await reportData(sessions.otherAdmin)).total, 1);
  assert.equal((await reportData(sessions.outsideAgent)).satisfaction.invited, 0);
  for (const key of ['customer', 'otherCustomer']) { await rejected(reportData(sessions[key]), 403); await rejected(reportExport(sessions[key], '1'), 403); }
  await rejected(reportData(undefined), 401);
});
test('SLA report computes fresh business-clock breaches and keeps pending targets distinct from passes', async () => {
  const policy = { id: randomUUID(), name: 'Synthetic report policy', timezone: 'UTC', weekly: Array.from({ length: 7 }, () => [[0, 1440]]), holidays: [], response_minutes: 1, resolution_minutes: 1 };
  await database().query(`INSERT INTO sla_policies(id,tenant_id,name,priority,response_minutes,resolution_minutes,timezone,weekly,enabled) VALUES($1,$2,$3,'*',1,1,'UTC',$4,false)`, [policy.id, fixture.businesses.cedar, policy.name, JSON.stringify(policy.weekly)]);
  await database().query('UPDATE sla_events SET occurred_at=now()-interval \'1 hour\',snapshot=$2 WHERE ticket_id=$1', [tickets.waiting, { status: 'open', merged: false, policy }]);
  const data = await reportData(sessions.agent);
  assert.deepEqual(data.sla, { eligible: 1, response_breached: 1, resolution_breached: 1, response_completed: 0, resolution_completed: 0 });
});
test('CSV exports are scoped, spreadsheet-safe, audited and revoked access is rechecked', async () => {
  const countExportEvents = async () => (await operationsData(sessions.admin)).events.filter(event => event.kind === 'report-export').length;
  const initialExportCount = await countExportEvents();
  const url = new URL('/api/reports/export?page=1', process.env.APP_ORIGIN);
  const post = origin => {
    const headers = new Headers({ cookie: `${SESSION_COOKIE}=${sessions.agent}` });
    if (origin !== undefined) headers.set('origin', origin);
    return exportRoute.POST(new NextRequest(url, { method: 'POST', headers }));
  };
  assert.equal(exportRoute.GET, undefined);
  assert.equal((await post('https://other.example.invalid')).status, 403);
  assert.equal(await countExportEvents(), initialExportCount);
  assert.equal((await post()).status, 403, 'Missing Origin must be rejected');
  assert.equal(await countExportEvents(), initialExportCount, 'Missing Origin must leave the export audit count unchanged');
  assert.equal((await post('null')).status, 403, 'Literal null Origin must be rejected');
  assert.equal(await countExportEvents(), initialExportCount, 'Literal null Origin must leave the export audit count unchanged');

  const response = await post(url.origin);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/csv; charset=utf-8');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const csv = await response.text();
  assert.ok(csv.includes('Report waiting'));
  assert.ok(csv.includes("'=")); assert.ok(!csv.includes('Report hidden')); assert.ok(!csv.includes('Foreign secret')); assert.ok(!csv.includes('Private intake'));
  assert.equal(await countExportEvents(), initialExportCount + 1);
  const summary = await reportExport(sessions.agent, '1', 'summary'); assert.ok(summary.includes('"response_mean_wall_minutes","45","2"')); assert.ok(summary.includes('"satisfaction_rating_mean","3","2"'));
  await rejected(reportExport(sessions.agent, '0'), 400); await rejected(reportExport(sessions.agent, '2'), 404);
  assert.equal(await countExportEvents(), initialExportCount + 2);
  await rejected(operationsData(sessions.agent), 403); await rejected(operationsData(sessions.customer), 403);
  await assert.rejects(database().query("UPDATE operation_events SET kind='tampered'"), /immutable/);
  const rejoin = await leaveGroup(database());
  assert.equal((await reportData(sessions.agent)).total, 0);
  assert.ok(!(await reportExport(sessions.agent, '1')).includes('HYPERLINK'));
  await rejoin();
});
test('CSV export rejects access lost after the snapshot and records no successful export', async t => {
  const initialAudits = await countReportExports();
  const query = pg.Client.prototype.query;
  const snapshotClients = new WeakSet();
  let revoked = false, rejoin;
  const probe = t.mock.method(pg.Client.prototype, 'query', function (sql, ...args) {
    if (sql === 'SELECT clock_timestamp() at') snapshotClients.add(this);
    const result = query.call(this, sql, ...args);
    if (sql !== 'COMMIT' || !snapshotClients.delete(this)) return result;
    // Commit releases the snapshot's shared lock. Make the permission change before export can begin the audit.
    return result.then(async commit => {
      await transaction(async writer => {
        await authorized(writer, sessions.admin, true);
        rejoin = await leaveGroup(writer);
      });
      revoked = true;
      return commit;
    });
  });
  try {
    const response = await exportResponse('summary');
    assert.equal(revoked, true);
    assert.equal(response.status, 409);
    assert.equal(response.headers.get('content-disposition'), null);
    assert.deepEqual(await response.json(), { error: 'Report access changed during export. Please try again.' });
    assert.equal(await countReportExports(), initialAudits);
  } finally {
    probe.mock.restore();
    if (revoked) await rejoin();
  }
});
test('report viewing and both CSV variants share a cumulative SLA history budget', { timeout: 30000 }, async t => {
  const tenant = fixture.businesses.cedar;
  const fixtureId = randomUUID();
  const appendHistory = (ids, count) => database().query(`INSERT INTO sla_events(tenant_id,ticket_id,occurred_at,snapshot)
    SELECT $1,ticket_id,statement_timestamp(),jsonb_build_object('status',CASE WHEN n%2=1 THEN 'open' ELSE 'resolved' END,
      'merged',false,'policy',null,'fixture',$4::text) FROM unnest($2::uuid[]) AS tickets(ticket_id)
    CROSS JOIN generate_series(1,$3::int) AS events(n) ORDER BY ticket_id,n`, [tenant, ids, count, fixtureId]);
  try {
    await appendHistory([tickets.hidden], reportSlaWorkLimit + 1);
    await appendHistory([tickets.fresh], 257);
    const view = await reportData(sessions.agent);
    assert.equal(view.oversized, null);
    assert.equal(view.total, 3);
    assert.equal(view.reopens, 129);
    await transaction(async reader => {
      // Keep a shared tenant lock open while the export takes its snapshot and records the audit.
      await authorized(reader, sessions.agent);
      const summary = await exportResponse('summary');
      assert.equal(summary.status, 200);
      assert.match(await summary.text(), /"reopen_transitions","129","3"/);
    });
    // Each ticket fits on its own. The combined replay exceeds the budget even though the loaded rows fit.
    await appendHistory([tickets.fresh, tickets.done], Math.floor(reportSlaWorkLimit / 3));
    await assertOversizedReport();

    // Measure rows actually returned by PostgreSQL, including the one-row exhaustion check.
    await appendHistory([tickets.fresh, tickets.done], Math.floor(reportSlaWorkLimit / 5));
    const query = pg.Client.prototype.query;
    const batchSizes = [];
    t.mock.method(pg.Client.prototype, 'query', function (sql, ...args) {
      const result = query.call(this, sql, ...args);
      if (typeof sql !== 'string' || !/^\s*SELECT\b[\s\S]*\bFROM\s+sla_events\b/i.test(sql)) return result;
      return result.then(batch => {
        batchSizes.push(batch.rowCount);
        return batch;
      });
    });
    assert.match((await reportData(sessions.agent)).oversized, /SLA history work limit/);
    assert.ok(batchSizes.length > 1);
    assert.ok(batchSizes.every(size => size <= 256), 'Report history query exceeded the batch cap');
    assert.equal(batchSizes.reduce((total, size) => total + size, 0), reportSlaWorkLimit + 1);
  } finally {
    await database().query("DELETE FROM sla_events WHERE tenant_id=$1 AND snapshot->>'fixture'=$2", [tenant, fixtureId]);
  }
});
test('a small SLA history can exhaust the shared report calendar budget', async () => {
  const tenant = fixture.businesses.cedar;
  const id = randomUUID();
  const policy = { id: randomUUID(), name: 'Synthetic long-running policy', timezone: 'UTC', weekly: Array.from({ length: 7 }, () => [[0, 1440]]), holidays: [], response_minutes: 60, resolution_minutes: 120 };
  await database().query(`INSERT INTO tickets(id,tenant_id,requester_id,group_id,subject,status)
    VALUES($1,$2,$3,$4,'Synthetic calendar budget','open')`, [id, tenant, fixture.users.customer.id, fixture.groups.cedar]);
  try {
    // One event spans more two-day calendar blocks than the entire report can process.
    const updated = await database().query(`UPDATE sla_events SET occurred_at=clock_timestamp()-$2*interval '2 days',snapshot=$3
      WHERE ticket_id=$1`, [id, reportSlaWorkLimit + 1, { status: 'open', merged: false, policy }]);
    assert.equal(updated.rowCount, 1);
    await assertOversizedReport();
  } finally {
    await database().query('DELETE FROM sla_events WHERE ticket_id=$1', [id]);
    await database().query('DELETE FROM tickets WHERE id=$1', [id]);
  }
});
test('admin CSV imports validate all rows atomically, strict headers, duplicate keys and tenant references', async () => {
  const run = (kind, csv, key = 'admin') => send(key, 'ops-import', { kind, csv });
  await run('organizations', 'name\nImported synthetic organization\n');
  await run('contacts', 'name,email,organization\nImported Contact,import-contact@example.invalid,Imported synthetic organization\n');
  await run('staff', 'name,email,role\nImported Agent,import-agent@example.invalid,agent\n');
  const contact = (await database().query('SELECT * FROM users WHERE email=$1', ['import-contact@example.invalid'])).rows[0];
  assert.equal(contact.tenant_id, fixture.businesses.cedar); assert.equal(contact.password_hash, null);
  await rejected(run('contacts', 'name,email,organization\nValid,batch-valid@example.invalid,\nInvalid,not-an-email,\n'), 400);
  assert.equal((await database().query("SELECT id FROM users WHERE email='batch-valid@example.invalid'")).rowCount, 0);
  await assert.rejects(run('staff', 'name,email,role\nA,DUP@example.invalid,agent\nB,dup@example.invalid,manager'), /Row 3: Duplicate/);
  await assert.rejects(run('contacts', 'name,email,organization\nA,a@example.invalid,Harbor Customer (synthetic)'), /Row 2: Organization/);
  await rejected(run('staff', 'name,email,role,tenant_id\nA,a@example.invalid,admin,foreign'), 400);
  await rejected(run('staff', 'name,email,role\nA,agent@example.invalid,agent'), 400);
  await rejected(run('staff', 'name,email,role\nA,new-agent@example.invalid,agent', 'manager'), 403);
  await rejected(run('organizations', 'name\nForbidden', 'customer'), 403);
  const race = await Promise.allSettled([run('organizations', 'name\nConcurrent organization'), run('organizations', 'name\nConcurrent organization')]);
  assert.equal(race.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal((await database().query("SELECT count(*)::int count FROM organizations WHERE name='Concurrent organization'")).rows[0].count, 1);
});
test('file and ticket archives preserve bytes, grants, lifecycle, feedback and history while blocking portal/API/mail/automation', async () => {
  const data = await ticketData(sessions.admin, tickets.fresh), message = data.messages[0].id, id = randomUUID(), bytes = Buffer.from('Archive bytes synthetic\n');
  await uploadFile(sessions.admin, { ticket: tickets.fresh, message, id, file: { filename: 'archive.txt', type: 'text/plain', content: bytes } });
  const fileOp = async (action, expected_archived_at = '', version) => send('admin', 'ops-archive', { kind: 'file', id, action, expected_archived_at, version: version ?? (await database().query('SELECT archive_version FROM attachments WHERE id=$1', [id])).rows[0].archive_version });
  await fileOp('archive'); await rejected(downloadFile(sessions.customer, id), 404); assert.equal((await ticketData(sessions.customer, tickets.fresh)).files.length, 0);
  const timestamp = (await database().query('SELECT archived_at FROM attachments WHERE id=$1', [id])).rows[0].archived_at.toISOString();
  await rejected(fileOp('restore'), 409); await fileOp('restore', timestamp); assert.deepEqual((await downloadFile(sessions.customer, id)).content, bytes);
  await rejected(fileOp('archive', '', 1), 409);
  const archive = async (action, key = 'admin', version) => send(key, 'ops-archive', { kind: 'ticket', id: tickets.fresh, action, version: version ?? (await database().query('SELECT version FROM tickets WHERE id=$1', [tickets.fresh])).rows[0].version });
  await rejected(archive('archive', 'manager'), 403); await rejected(archive('archive', 'otherAdmin'), 404); await rejected(archive('archive', 'admin', 0), 409);
  const before = await database().query('SELECT * FROM tickets WHERE id=$1', [tickets.fresh]);
  await archive('archive');
  const envNames = ['RESEND_WEBHOOK_SECRET', 'RESEND_RECEIVING_DOMAIN', 'RESEND_INBOUND_ADDRESS', 'RESEND_INBOUND_TENANT_ID'], savedEnv = Object.fromEntries(envNames.map(name => [name, process.env[name]]));
  try {
    process.env.RESEND_WEBHOOK_SECRET = 'whsec_' + randomBytes(32).toString('base64'); process.env.RESEND_RECEIVING_DOMAIN = 'archive.example.invalid'; process.env.RESEND_INBOUND_ADDRESS = 'support@archive.example.invalid'; process.env.RESEND_INBOUND_TENANT_ID = fixture.businesses.cedar;
    const route = randomBytes(24).toString('hex'), provider = randomUUID(), event = randomUUID(), timestamp = String(Math.floor(Date.now() / 1000));
    await database().query('INSERT INTO mail_reply_routes(token,tenant_id,ticket_id,recipient_id) VALUES($1,$2,$3,$4)', [route, fixture.businesses.cedar, tickets.fresh, fixture.users.customer.id]);
    const raw = JSON.stringify({ type: 'email.received', data: { email_id: provider }, created_at: new Date().toISOString() });
    const signature = createHmac('sha256', Buffer.from(process.env.RESEND_WEBHOOK_SECRET.slice(6), 'base64')).update(`${event}.${timestamp}.${raw}`).digest('base64');
    const headers = new Headers({ 'svix-id': event, 'svix-timestamp': timestamp, 'svix-signature': 'v1,' + signature });
    const mail = { id: provider, from: fixture.users.customer.email, to: [`reply+${route}@archive.example.invalid`], subject: 'Archived reply', text: 'Must not reopen', headers: {}, authentication: { dmarc: 'pass' }, files: [] };
    assert.equal(await receiveWebhook(raw, headers, async () => mail), 'imported');
    const next = (await database().query('SELECT id FROM tickets WHERE followup_of=$1', [tickets.fresh])).rows;
    assert.equal(next.length, 1, 'An answer to an archived ticket opens a follow-up');
    assert.equal(await receiveWebhook(raw, headers, async () => assert.fail('Replay must not retrieve mail')), 'duplicate');
  } finally { for (const name of envNames) { if (savedEnv[name] === undefined) delete process.env[name]; else process.env[name] = savedEnv[name]; } }
  for (const key of ['admin', 'agent', 'customer']) await rejected(ticketData(sessions[key], tickets.fresh), 404);
  await rejected(downloadFile(sessions.admin, id), 404);
  assert.ok(!(await workspaceData(sessions.customer, 'all')).tickets.some(ticket => ticket.id === tickets.fresh));
  assert.ok(!(await reportData(sessions.admin)).tickets.some(ticket => ticket.id === tickets.fresh));
  const invitation = (await database().query('SELECT id FROM satisfaction_invitations WHERE ticket_id=$1 LIMIT 1', [tickets.fresh])).rows[0].id;
  await rejected(send('customer', 'satisfaction-answer', { invitation_id: invitation, rating: '5', comment: '' }), 404);
  const delivery = randomUUID(); await database().query('INSERT INTO mail_outbox(id,tenant_id,ticket_id,message_id,recipient_id) VALUES($1,$2,$3,$4,$5)', [delivery, fixture.businesses.cedar, tickets.fresh, message, fixture.users.customer.id]);
  let sends = 0; assert.equal(await dispatchMail(delivery, async () => { sends++; return { id: 'unexpected' }; }), 'suppressed'); assert.equal(sends, 0);
  await runAutomation();
  assert.equal((await database().query('SELECT count(*)::int count FROM automation_actions WHERE ticket_id=$1', [tickets.fresh])).rows[0].count, 0);
  await archive('restore'); const after = (await database().query('SELECT * FROM tickets WHERE id=$1', [tickets.fresh])).rows[0];
  for (const field of ['status', 'requester_id', 'assignee_id', 'group_id', 'resolution_details', 'resolved_at', 'closed_at']) assert.deepEqual(after[field], before.rows[0][field]);
  assert.deepEqual((await downloadFile(sessions.customer, id)).content, bytes);
  assert.equal((await ticketData(sessions.customer, tickets.fresh)).satisfaction.length, 2);
  assert.equal((await database().query('SELECT state FROM mail_outbox WHERE id=$1', [delivery])).rows[0].state, 'suppressed');
});
test('pagination and concurrent archive writes have measured complete and deterministic outcomes', async () => {
  const started = performance.now();
  await database().query(`INSERT INTO tickets(id,tenant_id,requester_id,group_id,subject) SELECT gen_random_uuid(),$1,$2,$3,'Pagination fixture '||series FROM generate_series(1,125) series`, [fixture.businesses.cedar, fixture.users.customer.id, fixture.groups.cedar]);
  const buildMs = performance.now() - started, readStart = performance.now(), ids = new Set();
  const first = await workspaceData(sessions.agent, { queue: 'all', sort: 'number_desc', page_size: '25' });
  for (let page = 1; page <= first.pages; page++) for (const ticket of (await workspaceData(sessions.agent, { queue: 'all', sort: 'number_desc', page_size: '25', page: String(page) })).tickets) { assert.ok(!ids.has(ticket.id)); ids.add(ticket.id); }
  assert.equal(ids.size, first.total); assert.equal(first.total, 129); // With the follow-up from above, which waits without a group.
  const pageMs = performance.now() - readStart, exportStart = performance.now();
  const exportOne = await reportExport(sessions.agent, '1'), exportTwo = await reportExport(sessions.agent, '2');
  assert.equal(exportOne.split('\r\n').length - 2, 100); assert.equal(exportTwo.split('\r\n').length - 2, 29);
  const exportMs = performance.now() - exportStart, version = (await database().query('SELECT version FROM tickets WHERE id=$1', [tickets.waiting])).rows[0].version, raceStart = performance.now();
  const race = await Promise.allSettled(Array.from({ length: 4 }, () => send('admin', 'ops-archive', { kind: 'ticket', id: tickets.waiting, version, action: 'archive' })));
  assert.equal(race.filter(result => result.status === 'fulfilled').length, 1); assert.equal(race.filter(result => result.status === 'rejected' && result.reason.status === 409).length, 3);
  console.log(JSON.stringify({ dataset_visible: first.total, inserted: 125, page_size: 25, pages: first.pages, insertion_ms: Math.round(buildMs), pagination_ms: Math.round(pageMs), export_pages: 2, export_ms: Math.round(exportMs), concurrent_writers: 4, committed: 1, conflicts: 3, concurrency_ms: Math.round(performance.now() - raceStart) }));
});
test('departing-agent validation is atomic, reassignment preserves history and revokes old sessions', async () => {
  const source = fixture.users.agent.id;
  await send('admin', 'knowledge-category', { name: 'Departure category' });
  const category = (await database().query("SELECT id FROM help_categories WHERE name='Departure category'")).rows[0].id;
  const path = await send('admin', 'knowledge-save', { title: 'Departing knowledge owner', body: 'Preserve immutable history', status: 'published', visibility: 'staff', category_id: category, owner_id: source });
  const article = path.split('/').pop();
  await rejected(send('admin', 'deactivate-contact', { id: source }), 409);
  await rejected(send('admin', 'ops-depart', { source_id: source, replacement_id: fixture.users.outsideAgent.id }), 400);
  assert.ok((await database().query('SELECT active FROM users WHERE id=$1', [source])).rows[0].active);
  // A ticket without a group goes to whoever takes over, and that person can open it.
  const loose = randomUUID();
  await database().query("INSERT INTO tickets(id,tenant_id,requester_id,assignee_id,subject) VALUES($1,$2,$3,$4,'Without a group')", [loose, fixture.businesses.cedar, fixture.users.customer.id, source]);
  const before = (await database().query('SELECT count(*)::int count FROM tickets WHERE assignee_id=$1', [source])).rows[0].count;
  await send('admin', 'ops-depart', { source_id: source, replacement_id: fixture.users.manager.id });
  assert.equal((await database().query('SELECT owner_id FROM help_articles WHERE id=$1', [article])).rows[0].owner_id, fixture.users.manager.id);
  assert.equal((await ticketData(sessions.manager, loose)).ticket.assignee_id, fixture.users.manager.id);
  const revisions = (await database().query('SELECT version,owner_id FROM help_revisions WHERE article_id=$1 ORDER BY version', [article])).rows;
  assert.deepEqual(revisions, [{ version: 1, owner_id: source }, { version: 2, owner_id: fixture.users.manager.id }]);
  assert.equal((await database().query('SELECT count(*)::int count FROM tickets WHERE assignee_id=$1', [source])).rows[0].count, 0);
  assert.equal((await database().query("SELECT count(*)::int count FROM ticket_events WHERE kind='departing-reassignment'")).rows[0].count, before);
  await rejected(reportData(sessions.agent), 401); await rejected(signIn({ ...fixture.users.agent, password: fixture.password }), 401);
});
test('existing administrator recovery rotates credentials and revokes sessions without a bypass or new account', async () => {
  const secret = randomBytes(32).toString('hex'), newPassword = randomBytes(24).toString('hex');
  await database().query("INSERT INTO recovery_tokens(token_hash,tenant_id,user_id,expires_at) VALUES($1,$2,$3,now()+interval '30 minutes')", [digest(secret), fixture.businesses.cedar, fixture.users.admin.id]);
  await resetPassword({ token: secret, password: newPassword });
  await rejected(operationsData(sessions.admin), 401); await rejected(signIn({ ...fixture.users.admin, password: fixture.password }), 401);
  await rejected(resetPassword({ token: secret, password: newPassword }), 400);
  sessions.admin = await signIn({ ...fixture.users.admin, password: newPassword }); assert.ok((await operationsData(sessions.admin)).user.id === fixture.users.admin.id);
});
