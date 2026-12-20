import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomUUID, randomBytes, createHmac } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { NextRequest } from 'next/server.js';
import * as exportRoute from '../app/api/reports/export/route.ts';
import { migrate } from '../scripts/migrate.mjs';
import { fixtures, requireIsolatedDatabase } from '../scripts/fixtures.mjs';
import { database, closeDatabase } from '../lib/db.ts';
import { signIn, resetPassword } from '../lib/auth.ts';
import { digest, SESSION_COOKIE } from '../lib/security.ts';
import { mutate, ticketData, workspaceData } from '../lib/resolve.ts';
import { reportData, reportExport } from '../lib/reports.ts';
import { operationsData } from '../lib/operations.ts';
import { uploadFile, downloadFile } from '../lib/files.ts';
import { dispatchMail } from '../lib/mail-outbox.ts';
import { runAutomation } from '../lib/automation.ts';
import { receiveWebhook } from '../lib/mail-inbound.ts';

let fixture, sessions;
const tickets = {}, now = Date.now(), rejected = (promise, status) => assert.rejects(promise, error => error.status === status);
const send = (key, operation, input) => mutate(sessions[key], operation, { actor_id: fixture.users[key].id, ...input });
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
  const ratings = [
    ['fresh', 1, 5, '2025-02-10T00:00:00Z'],
    ['fresh', 2, 1, '2025-02-10T23:59:59Z'],
    ['old', 1, 2, '2025-02-09T23:59:59Z'],
    ['hidden', 1, 2, '2025-02-11T00:00:00Z'],
    ['foreign', 1, 1, '2025-02-10T12:00:00Z'],
  ];
  for (const [ticket, cycle, rating, date] of ratings) {
    await database().query(`INSERT INTO satisfaction_invitations(id,tenant_id,ticket_id,requester_id,cycle,rating,answered_at,comment)
      SELECT gen_random_uuid(),tenant_id,id,requester_id,$2,$3,$4,'Private synthetic feedback' FROM tickets WHERE id=$1`, [tickets[ticket], cycle, rating, date]);
  }
  await database().query('INSERT INTO satisfaction_invitations(id,tenant_id,ticket_id,requester_id,cycle) VALUES(gen_random_uuid(),$1,$2,$3,1)', [fixture.businesses.cedar, tickets.done, fixture.users.customer.id]);
  for (const status of ['resolved', 'open']) await database().query('INSERT INTO sla_events(tenant_id,ticket_id,snapshot) VALUES($1,$2,$3)', [fixture.businesses.cedar, tickets.fresh, { status, merged: false, policy: null }]);
});
after(closeDatabase);

test('low ratings use UTC response dates, resolution cycles and current lead ticket scope', async () => {
  const day = { from: '2025-02-10', through: '2025-02-10' };
  const filtered = await reportData(sessions.manager, day);
  const unfiltered = await reportData(sessions.manager);
  const ticket = unfiltered.tickets.find(row => row.id === tickets.fresh);
  assert.deepEqual(filtered.lowRatings.rows, [{
    ticket_id: ticket.id, number: ticket.number, rating: 1, answered_at: new Date('2025-02-10T23:59:59Z'), cycle: 2,
  }]);
  assert.deepEqual(filtered.satisfaction, unfiltered.satisfaction);
  assert.equal((await ticketData(sessions.manager, ticket.id)).ticket.id, ticket.id);
  await rejected(ticketData(sessions.manager, tickets.hidden), 404);
  await rejected(ticketData(sessions.manager, tickets.foreign), 404);
  assert.deepEqual((await reportData(sessions.admin, day)).lowRatings.rows.map(row => row.ticket_id), [ticket.id]);
  assert.deepEqual((await reportData(sessions.admin)).lowRatings.rows.map(row => row.ticket_id), [tickets.hidden, ticket.id, tickets.old]);
  assert.deepEqual((await reportData(sessions.otherAdmin, day)).lowRatings.rows.map(row => row.ticket_id), [tickets.foreign]);
  assert.equal((await reportData(sessions.agent, day)).lowRatings, null);
  await rejected(reportData(sessions.customer, day), 403);
  await rejected(reportData(sessions.manager, { from: '2025-02-30' }), 400);
  const reversed = await reportData(sessions.manager, { from: '2025-02-11', through: day.through });
  assert.deepEqual(reversed.satisfaction, filtered.satisfaction);
  assert.deepEqual(reversed.lowRatings, {
    from: '2025-02-11', through: day.through, page: 1, hasNext: false, rows: [],
    rangeError: 'The start date must be on or before the end date.',
  });

  const grant = { ticket_id: tickets.hidden, kind: 'user', target_id: fixture.users.manager.id };
  await send('admin', 'ticket-grant', grant);
  assert.deepEqual((await reportData(sessions.manager)).lowRatings.rows.map(row => row.ticket_id), [tickets.hidden, ticket.id]);
  await send('admin', 'ticket-grant', { ...grant, remove: 'yes' });
  assert.deepEqual((await reportData(sessions.manager)).lowRatings.rows.map(row => row.ticket_id), [ticket.id]);

  await database().query(`INSERT INTO satisfaction_invitations(id,tenant_id,ticket_id,requester_id,cycle,rating,answered_at)
    SELECT gen_random_uuid(),tenant_id,id,requester_id,cycle,1,'2025-02-10T12:00:00Z'
    FROM tickets CROSS JOIN generate_series(2,51) AS cycles(cycle) WHERE id=$1`, [tickets.foreign]);
  const firstPage = (await reportData(sessions.otherAdmin, day)).lowRatings;
  const nextPage = (await reportData(sessions.otherAdmin, { ...day, ratingsPage: '2' })).lowRatings;
  assert.equal(firstPage.rows.length, 50);
  assert.equal(firstPage.hasNext, true);
  assert.deepEqual(nextPage.rows.map(row => row.cycle), [51]);
  assert.equal(nextPage.hasNext, false);
});

test('reports scope tickets before aggregates and reconcile counts, age, workload, minutes, reopens and satisfaction', async () => {
  const data = await reportData(sessions.agent);
  assert.equal(data.total, 3); assert.equal(data.backlog, 2); assert.deepEqual(data.aging, [1, 1, 0, 0]);
  assert.equal(data.workload.find(item => item.id === fixture.users.agent.id).count, 1);
  assert.deepEqual(data.response, { count: 2, total_minutes: 90, mean_minutes: 45 });
  assert.deepEqual(data.resolution, { count: 1, total_minutes: 120, mean_minutes: 120 });
  assert.equal(data.reopens, 1); assert.deepEqual(data.satisfaction, { invited: 3, answered: 2, rating_sum: 6, positive: 1, mean: 3 });
  assert.equal(data.sla.eligible, 0);
  const admin = await reportData(sessions.admin); assert.equal(admin.total, 5); assert.equal(admin.backlog, 3); assert.deepEqual(admin.aging, [1, 1, 0, 1]);
  assert.deepEqual(admin.resolution, { count: 2, total_minutes: 360, mean_minutes: 180 });
  assert.equal((await reportData(sessions.otherAdmin)).total, 1);
  assert.deepEqual((await reportData(sessions.outsideAgent)).satisfaction, { invited: 2, answered: 2, rating_sum: 4, positive: 0, mean: 2 });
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
  await database().query('DELETE FROM group_members WHERE tenant_id=$1 AND group_id=$2 AND user_id=$3', [fixture.businesses.cedar, fixture.groups.cedar, fixture.users.agent.id]);
  assert.equal((await reportData(sessions.agent)).total, 0);
  assert.ok(!(await reportExport(sessions.agent, '1')).includes('HYPERLINK'));
  await database().query('INSERT INTO group_members VALUES($1,$2,$3)', [fixture.businesses.cedar, fixture.groups.cedar, fixture.users.agent.id]);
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
    assert.equal(await receiveWebhook(raw, headers, async () => mail), 'triage');
    assert.equal(await receiveWebhook(raw, headers, async () => assert.fail('Replay must not retrieve mail')), 'duplicate');
  } finally { for (const name of envNames) { if (savedEnv[name] === undefined) delete process.env[name]; else process.env[name] = savedEnv[name]; } }
  for (const key of ['admin', 'agent', 'customer']) await rejected(ticketData(sessions[key], tickets.fresh), 404);
  await rejected(downloadFile(sessions.admin, id), 404);
  assert.ok(!(await workspaceData(sessions.customer, 'all')).tickets.some(ticket => ticket.id === tickets.fresh));
  const report = await reportData(sessions.admin);
  assert.ok(!report.tickets.some(ticket => ticket.id === tickets.fresh));
  assert.ok(!report.lowRatings.rows.some(row => row.ticket_id === tickets.fresh));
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
  assert.equal(ids.size, first.total); assert.equal(first.total, 128);
  const pageMs = performance.now() - readStart, exportStart = performance.now();
  const exportOne = await reportExport(sessions.agent, '1'), exportTwo = await reportExport(sessions.agent, '2');
  assert.equal(exportOne.split('\r\n').length - 2, 100); assert.equal(exportTwo.split('\r\n').length - 2, 28);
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
  const before = (await database().query('SELECT count(*)::int count FROM tickets WHERE assignee_id=$1', [source])).rows[0].count;
  await send('admin', 'ops-depart', { source_id: source, replacement_id: fixture.users.manager.id });
  assert.equal((await database().query('SELECT owner_id FROM help_articles WHERE id=$1', [article])).rows[0].owner_id, fixture.users.manager.id);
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
