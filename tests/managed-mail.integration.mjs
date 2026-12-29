import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { POST as automationTick } from '../app/api/automation/tick/route.ts';
import { requestRecovery, resetPassword, signIn } from '../lib/auth.ts';
import { closeDatabase, database } from '../lib/db.ts';
import { downloadFile, uploadFile } from '../lib/files.ts';
import { pollManagedInbox, runManagedMail } from '../lib/managed-mail-automation.ts';
import { dispatchMail, dispatchManagedReply } from '../lib/mail-outbox.ts';
import { ticketData } from '../lib/resolve.ts';
import { fixtures, requireIsolatedDatabase } from '../scripts/fixtures.mjs';
import { migrate } from '../scripts/migrate.mjs';
import { mutate } from './ticket-actions.mjs';

const inbox = 'app-aaaaaaaaaaaaaaaaaaaaaaaa-published@inbox.example.invalid';
const sends = new Map();
const paths = [];
const nextPage = 'syntheticpage0000001';
let server, people, tenant, legacy, legacyTicket, legacyRoute, activeTicket, replyAddress;
let holdNext, pendingPost, conflictNext, page, pageCursor = null, nextSend = { status: 'queued' };
const uses = {};
const firstPayload = id => JSON.parse(sends.get('reply:' + id).payload);
const mailQuery = async id => (await database().query('SELECT * FROM managed_mail_jobs WHERE id=$1', [id])).rows[0];
const replyQuery = id => mailQuery('reply:' + id);
const forgetPoll = id => database().query('UPDATE managed_mail_jobs SET checked_at=NULL WHERE id=$1', [id]);

async function fixtureRequest(req, res) {
  const chunks = [];
  for await (const part of req) chunks.push(part);
  const body = Buffer.concat(chunks).toString('utf8');
  assert.match(req.headers.authorization || '', /Credential=fixture\/\d{8}\/us-east-1\/execute-api\/aws4_request/);
  assert.equal(req.headers['x-amz-content-sha256'], createHash('sha256').update(body).digest('hex'));
  const url = new URL(req.url, 'http://localhost');
  assert.ok(url.pathname.startsWith('/stage/v1/'), 'Expected native API stage path');
  paths.push([req.method, url.pathname, url.search]);
  const reply = (status, value) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
  if (url.pathname === '/stage/v1/inbox') {
    const cursor = url.searchParams.get('cursor');
    return reply(200, cursor === nextPage ? { messages: page, cursor: pageCursor } : { messages: [], cursor: nextPage });
  }
  if (req.method === 'GET') {
    const key = decodeURIComponent(url.pathname.split('/').pop());
    return sends.has(key) ? reply(200, sends.get(key).receipt) : reply(404, {});
  }
  const key = req.headers['idempotency-key'];
  assert.match(key, /^[A-Za-z0-9._:~-]{1,128}$/);
  assert.ok(req.headers.authorization.includes('idempotency-key;'));
  const input = JSON.parse(body);
  assert.match(input.to, /@example\.invalid$/);
  assert.ok(input.html && input.text && !input.subject.includes('\n'));
  if (conflictNext) {
    conflictNext = false;
    return reply(409, { error: 'Key reused with different content' });
  }
  if (sends.has(key)) {
    const saved = sends.get(key);
    saved.posts++;
    assert.equal(body, saved.payload, 'Retry keeps the exact persisted request');
    return reply(200, saved.receipt);
  }
  sends.set(key, { payload: body, posts: 1, receipt: nextSend });
  nextSend = { status: 'queued' };
  if (holdNext) {
    holdNext = false;
    pendingPost();
    return;
  }
  return reply(202, sends.get(key).receipt);
}

async function createTicket(subject) {
  const input = { requester_id: people.users.customer.id, group_id: people.groups.cedar, subject, body: 'A synthetic support request.' };
  return (await mutate(uses.admin, 'create-ticket', input)).split('/').pop();
}
async function reply(ticket, body) {
  await mutate(uses.agent, 'reply', { ticket_id: ticket, body });
  const { messages } = await ticketData(uses.agent, ticket);
  return messages.find(message => message.body === body);
}

function automationRequest(headers, workspace = tenant) {
  const url = process.env.APP_ORIGIN + '/api/automation/tick?tenant=' + workspace;
  return new Request(url, { method: 'POST', headers });
}

function automationAuthorization(workspace = tenant) {
  const signer = createHmac('sha256', process.env.RESOLVE_AUTOMATION_KEY);
  return 'Bearer ' + signer.update('resolve:automation:' + process.env.APP_ORIGIN + ':' + workspace).digest('hex');
}

before(async () => {
  requireIsolatedDatabase();
  await database().query('CREATE SCHEMA managed_email_synthetic');
  await closeDatabase();
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.set('options', '-csearch_path=managed_email_synthetic');
  process.env.DATABASE_URL = url.href;
  const db = database();
  const directory = new URL('../migrations/', import.meta.url);
  await db.query('CREATE TABLE resolve_migrations(name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
  for (const name of (await readdir(directory)).filter(name => /^0(?:0[1-9]|1[01])_.*\.sql$/.test(name)).sort()) {
    const source = await readFile(new URL(name, directory), 'utf8');
    await db.query(source);
    await db.query('INSERT INTO resolve_migrations(name,checksum) VALUES($1,$2)', [name, createHash('sha256').update(source).digest('hex')]);
  }
  people = await fixtures();
  tenant = people.businesses.cedar;
  for (const key of ['admin', 'agent', 'customer', 'colleague', 'otherCustomer']) {
    uses[key] = await signIn({ ...people.users[key], password: people.password });
  }
  // The tables are still old here, so this ticket is written the way they were.
  legacyTicket = randomUUID();
  await db.query('INSERT INTO tickets(id,tenant_id,requester_id,group_id,subject) VALUES($1,$2,$3,$4,$5)', [legacyTicket, tenant, people.users.customer.id, people.groups.cedar, 'Legacy conversation']);
  legacyRoute = 'f'.repeat(48);
  await db.query('INSERT INTO mail_reply_routes(token,tenant_id,ticket_id,recipient_id) VALUES($1,$2,$3,$4)',
    [legacyRoute, tenant, legacyTicket, people.users.customer.id]);
  const legacyMessage = randomUUID();
  await db.query('INSERT INTO messages(id,tenant_id,ticket_id,author_id,body) VALUES($1,$2,$3,$4,$5)',
    [legacyMessage, tenant, legacyTicket, people.users.agent.id, 'Previously attempted email.']);
  const result = await db.query(`INSERT INTO mail_outbox(id,tenant_id,ticket_id,message_id,recipient_id,state,attempts,first_attempt_at,payload,error)
    VALUES($1,$2,$3,$4,$5,'failed',1,now(),$6,'Delivery unconfirmed.') RETURNING *`,
    [randomUUID(), tenant, legacyTicket, legacyMessage, people.users.customer.id,
      { to: people.users.customer.email, subject: 'Legacy', text: 'Original text-only request.' }]);
  legacy = result.rows[0];
  await migrate();
  await migrate();

  process.env.AWS_ACCESS_KEY_ID = 'fixture';
  process.env.AWS_SECRET_ACCESS_KEY = 'synthetic-loopback-key';
  delete process.env.AWS_PROFILE;
  process.env.AWS_REGION = 'us-east-1';
  process.env.RESOLVE_AUTOMATION_KEY = randomBytes(32).toString('hex');
  process.env.NEANDER_EMAIL_INBOUND_ADDRESS = inbox;
  server = createServer((req, res) => fixtureRequest(req, res).catch(error => {
    res.writeHead(500).end();
    server.emit('fixture-error', error);
  }));
  server.on('fixture-error', error => assert.fail(error));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  process.env.NEANDER_EMAIL_API_URL = 'http://127.0.0.1:' + server.address().port + '/stage';
  page = [];
});
after(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  await closeDatabase();
});

test('a populated migration retains old routes and unconfirmed direct sends without creating managed jobs', async () => {
  await runManagedMail(tenant);
  const { managed, ...record } = (await database().query('SELECT * FROM mail_outbox WHERE id=$1', [legacy.id])).rows[0];
  assert.equal(managed, false);
  assert.deepEqual(record, legacy);
  assert.equal(await replyQuery(legacy.id), undefined);
  assert.equal(sends.size, 0);
  assert.equal((await database().query('SELECT managed_alias FROM mail_reply_routes WHERE token=$1', [legacyRoute])).rows[0].managed_alias, null);
});

test('outbound persists the same signed request across a killed worker, competing workers and receipt changes', { timeout: 15_000 }, async () => {
  activeTicket = legacyTicket;
  await mutate(uses.agent, 'note', { ticket_id: activeTicket, body: 'PRIVATE STAFF NOTE' });
  const message = await reply(activeTicket, 'A public reply after migration.');
  const note = (await ticketData(uses.agent, activeTicket)).messages.find(item => item.private);
  const publicFile = await uploadFile(uses.agent, { ticket: activeTicket, message: message.id, id: randomUUID(), file: {
    filename: 'public.txt', type: 'text/plain', content: Buffer.from('Example public file'),
  } });
  const privateFile = await uploadFile(uses.agent, { ticket: activeTicket, message: note.id, id: randomUUID(), file: {
    filename: 'private.txt', type: 'text/plain', content: Buffer.from('Example private file'),
  } });
  const id = (await database().query('SELECT id FROM mail_outbox WHERE message_id=$1', [message.id])).rows[0].id;
  const key = 'reply:' + id;
  assert.equal(await dispatchMail(id, () => assert.fail('Managed emails use no direct sender')), 'managed');
  holdNext = true;
  const received = new Promise(resolve => { pendingPost = resolve; });
  const child = spawn(process.execPath, ['--input-type=module', '--eval',
    "import { dispatchManagedReply } from './lib/mail-outbox.ts'; await dispatchManagedReply(process.argv[1], process.argv[2]);",
    id, tenant], { stdio: ['ignore', 'inherit', 'inherit'] });
  const exit = once(child, 'exit');
  try {
    await Promise.race([received, exit.then(() => assert.fail('Worker exited before the API received its request'))]);
    child.kill('SIGKILL');
    assert.deepEqual(await exit, [null, 'SIGKILL']);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
  const interrupted = await replyQuery(id);
  assert.equal(interrupted.status, 'unconfirmed');
  assert.ok(interrupted.request.length > 30);
  assert.ok(!interrupted.request.includes(Buffer.from(message.body)));

  const sent = firstPayload(id);
  replyAddress = sent.reply_to;
  assert.match(replyAddress, /^app-[a-f0-9]{24}-published\+[a-f0-9]{24}@inbox\.example\.invalid$/);
  const route = (await database().query('SELECT token,managed_alias FROM mail_reply_routes WHERE ticket_id=$1', [activeTicket])).rows[0];
  assert.equal(route.token, legacyRoute);
  assert.ok(replyAddress.includes('+' + route.managed_alias + '@'));
  assert.equal(sent.subject, 'Cedar Support (synthetic): Legacy conversation');
  assert.ok(sent.text.includes('/api/files/' + publicFile) && sent.html.includes('/api/files/' + publicFile));
  assert.ok(!JSON.stringify(sent).includes(privateFile) && !JSON.stringify(sent).includes('PRIVATE STAFF NOTE'));
  assert.equal((await downloadFile(uses.customer, publicFile)).filename, 'public.txt');
  await assert.rejects(downloadFile(uses.customer, privateFile), { status: 404 });
  assert.deepEqual(Object.keys(sent).sort(), ['html', 'reply_to', 'subject', 'text', 'to']);

  await Promise.all(Array.from({ length: 6 }, () => dispatchManagedReply(id, tenant)));
  assert.equal(sends.get(key).posts, 2);
  assert.equal((await replyQuery(id)).status, 'queued');
  assert.equal((await replyQuery(id)).request, null);
  const retryAt = 1_850_000_000;
  sends.get(key).receipt = { status: 'uncertain', retry_at: retryAt };
  await forgetPoll(key);
  await dispatchManagedReply(id, tenant);
  assert.equal((await replyQuery(id)).status, 'uncertain');
  assert.equal((await replyQuery(id)).retry_at.getTime(), retryAt * 1000);
  sends.get(key).receipt = { status: 'accepted', provider_message_id: 'synthetic-provider-id' };
  await forgetPoll(key);
  await dispatchManagedReply(id, tenant);
  assert.equal((await replyQuery(id)).status, 'accepted');
  assert.equal((await replyQuery(id)).provider_message_id, 'synthetic-provider-id');
  assert.equal(sends.get(key).posts, 2);
  assert.ok((await ticketData(uses.agent, activeTicket)).deliveries.some(delivery => delivery.managed_status === 'accepted'));
  assert.deepEqual((await ticketData(uses.customer, activeTicket)).deliveries, []);
});

test('a revoked recipient cannot trigger a new send after an unconfirmed request', async () => {
  const message = await reply(activeTicket, 'Unconfirmed reply to a changing address.');
  const id = (await database().query('SELECT id FROM mail_outbox WHERE message_id=$1', [message.id])).rows[0].id;
  const key = 'reply:' + id;
  holdNext = true;
  pendingPost = () => {};
  await dispatchManagedReply(id, tenant);
  assert.equal((await replyQuery(id)).status, 'unconfirmed');
  await database().query("UPDATE users SET email='changed@example.invalid' WHERE id=$1", [people.users.customer.id]);
  try {
    await forgetPoll(key);
    await dispatchManagedReply(id, tenant);
    assert.equal(sends.get(key).posts, 1);
    assert.equal((await replyQuery(id)).request, null);
    assert.equal((await replyQuery(id)).status, 'queued');
  } finally {
    await database().query('UPDATE users SET email=$2 WHERE id=$1', [people.users.customer.id, people.users.customer.email]);
  }
});

test('password reset uses the same receipt model and keeps rejected and expired tokens unusable', async () => {
  const person = people.users.customer;
  const lookup = async () => (await database().query(`SELECT j.*,r.used_at FROM managed_mail_jobs j
    JOIN recovery_tokens r ON r.token_hash=j.recovery_hash WHERE r.user_id=$1 ORDER BY j.created_at DESC LIMIT 1`, [person.id])).rows[0];
  const resetToken = id => /#token=([a-f0-9]{64})/.exec(JSON.parse(sends.get(id).payload).text)[1];
  await requestRecovery(person);
  const queued = await lookup();
  assert.equal(queued.status, 'queued');
  assert.equal(queued.request, null);
  assert.match(JSON.parse(sends.get(queued.id).payload).html, /30 minutes/);
  assert.notEqual(resetToken(queued.id), queued.recovery_hash);

  sends.get(queued.id).receipt = { status: 'expired' };
  await forgetPoll(queued.id);
  assert.equal((await automationTick(automationRequest({}))).status, 401);
  assert.equal((await lookup()).status, 'queued');
  assert.equal((await automationTick(automationRequest({ authorization: automationAuthorization() }))).status, 200);
  assert.equal((await lookup()).status, 'expired');
  assert.ok((await lookup()).used_at);
  await assert.rejects(resetPassword({ token: resetToken(queued.id), password: 'Another fictional password' }), { status: 400 });

  nextSend = { status: 'rejected', error_code: 'MessageRejected' };
  await requestRecovery(person);
  const rejected = await lookup();
  assert.equal(rejected.status, 'rejected');
  assert.equal(rejected.error_code, 'MessageRejected');
  assert.ok(rejected.used_at);
  await assert.rejects(resetPassword({ token: resetToken(rejected.id), password: 'Another fictional password' }), { status: 400 });
});

test('signed inbox advances empty pages, enforces route scope and sender authorization, and deduplicates replays', async () => {
  const customer = people.users.customer;
  await database().query('UPDATE users SET email=$1 WHERE id=$2', [customer.email, people.users.otherCustomer.id]);
  const message = (suffix, overrides = {}) => ({
    receipt_id: 'syntheticreceipt' + suffix, from: customer.email, to: [replyAddress], subject: 'Re: Legacy conversation',
    text: 'Persisted native plain-text reply', sender_authenticated: true, text_truncated: false, headers: {}, ...overrides,
  });
  page = [
    message('0001', { text: 'Persisted\0native plain-text reply' }),
    message('0002', { sender_authenticated: false, text: 'Unverified body' }),
    message('0003', { from: people.users.colleague.email, text: 'Another recipient' }),
    message('0004', { headers: { 'Auto-Submitted': 'auto-replied' }, text: 'Automatic reply' }),
    message('0005', { text_truncated: true, text: 'Truncated body' }),
    message('0006', { to: [inbox], text: 'Ambiguous business intake' }),
  ];
  await pollManagedInbox(people.businesses.harbor);
  await pollManagedInbox(people.businesses.harbor);
  assert.equal((await database().query("SELECT count(*)::int AS n FROM mail_received WHERE provider_id LIKE 'ses:%'")).rows[0].n, 0);
  // Earlier ticks may have left this tenant on either side of an empty page.
  for (let i = 0; i < 4; i++) await pollManagedInbox(tenant);
  assert.ok(paths.some(([, path, search]) => path.endsWith('/inbox') && search === '?cursor=' + nextPage));
  await closeDatabase();
  const saved = await ticketData(uses.customer, activeTicket);
  assert.equal(saved.ticket.id, legacyTicket);
  assert.equal(saved.messages.filter(item => item.body === 'Persisted\uFFFDnative plain-text reply').length, 1);
  assert.ok(!saved.messages.some(item => [page[1], page[2], page[3], page[5]].some(mail => mail.text === item.body)));
  const notes = (await ticketData(uses.agent, activeTicket)).mailNotes;
  assert.deepEqual(notes.map(note => note.shortened).sort(), [false, true]);
  assert.equal(saved.files.length, 1);
  await assert.rejects(ticketData(uses.otherCustomer, activeTicket), { status: 404 });
  assert.deepEqual((await database().query("SELECT outcome FROM mail_received WHERE provider_id LIKE 'ses:%' ORDER BY provider_id")).rows.map(row => row.outcome),
    ['imported', 'triage', 'imported', 'suppressed-automatic', 'imported']);
  assert.equal((await database().query('SELECT count(*)::int AS n FROM mail_intake WHERE tenant_id=$1', [tenant])).rows[0].n, 1);
});

test('a configured workspace owns new bare-address mail while reply aliases keep their original tenant', async () => {
  process.env.RESOLVE_INBOUND_WORKSPACE = people.users.otherCustomer.workspace;
  try {
    page = [{
      receipt_id: 'syntheticreceipt0007', from: people.users.customer.email, to: [inbox], subject: 'New managed request',
      text: 'A new request for the configured business.', sender_authenticated: true, text_truncated: false, headers: {},
    }];
    for (let i = 0; i < 2; i++) await pollManagedInbox(tenant);
    assert.equal((await database().query("SELECT 1 FROM tickets WHERE subject='New managed request'")).rowCount, 0);
    for (let i = 0; i < 4; i++) await pollManagedInbox(people.businesses.harbor);
    const record = (await database().query("SELECT id,tenant_id,requester_id FROM tickets WHERE subject='New managed request'")).rows;
    assert.equal(record.length, 1);
    assert.equal(record[0].tenant_id, people.businesses.harbor);
    assert.equal(record[0].requester_id, people.users.otherCustomer.id);
    assert.equal((await ticketData(uses.otherCustomer, record[0].id)).messages[0].body, page[0].text);
    await assert.rejects(ticketData(uses.customer, record[0].id), { status: 404 });
  } finally {
    delete process.env.RESOLVE_INBOUND_WORKSPACE;
  }
});

test('a conflicting provider key is held for review without a new send or adoption of another receipt', async () => {
  const message = await reply(activeTicket, 'A reply with a conflicting provider key.');
  const id = (await database().query('SELECT id FROM mail_outbox WHERE message_id=$1', [message.id])).rows[0].id;
  const key = 'reply:' + id;
  conflictNext = true;
  await dispatchManagedReply(id, tenant);
  const held = await replyQuery(id);
  assert.equal(held.status, 'unconfirmed');
  assert.equal(held.error_code, 'request_conflict');
  assert.equal(held.request, null);
  const calls = paths.length;
  await forgetPoll(key);
  await dispatchManagedReply(id, tenant);
  assert.equal(paths.length, calls);
  assert.ok((await ticketData(uses.agent, activeTicket)).deliveries.some(delivery => delivery.managed_status === 'conflict'));
});

test('queued merged-ticket replies require current primary email participation', async () => {
  const source = await createTicket('Queued reply source');
  const primary = await createTicket('Queued reply primary');
  const recipient = people.users.colleague.id;
  const version = async (ticket) => (await ticketData(uses.admin, ticket)).ticket.version;

  for (const ticket of [source, primary]) {
    await mutate(uses.admin, 'ticket-grant', { ticket_id: ticket, kind: 'user', target_id: recipient });
    await mutate(uses.admin, 'participant', { ticket_id: ticket, actor_id: people.users.admin.id,
      version: await version(ticket), user_id: recipient });
  }
  const message = await reply(source, 'Fictional reply awaiting managed delivery.');
  const getOutbox = async () => (await database().query(
    'SELECT id,state FROM mail_outbox WHERE tenant_id=$1 AND message_id=$2 AND recipient_id=$3',
    [tenant, message.id, recipient])).rows[0];
  const before = await getOutbox();
  assert.equal(before.state, 'queued');
  await mutate(uses.admin, 'merge', { ticket_id: source, actor_id: people.users.admin.id,
    version: await version(source), primary_id: primary, primary_version: await version(primary) });
  await mutate(uses.admin, 'participant', { ticket_id: primary, actor_id: people.users.admin.id,
    version: await version(primary), user_id: recipient, remove: 'yes' });
  assert.ok((await ticketData(uses.colleague, source)).messages.some(item => item.id === message.id));

  await dispatchManagedReply(before.id, tenant);
  assert.equal((await getOutbox()).state, 'suppressed');
  assert.equal(await replyQuery(before.id), undefined);
  assert.equal(sends.has('reply:' + before.id), false);
});

test('scheduled inbox rejects invalid addresses and retries a page after transient storage failure', async () => {
  const db = database();
  const customer = people.users.customer;
  const originalPage = page;
  pageCursor = 'syntheticadvancedcursor';
  process.env.RESOLVE_INBOUND_WORKSPACE = customer.workspace;
  const message = (number, overrides = {}) => ({
    receipt_id: 'syntheticaddress' + number, from: customer.email, to: [inbox],
    subject: 'Address verification ' + number, text: 'Fictional address check ' + number,
    sender_authenticated: true, text_truncated: false, headers: {}, ...overrides,
  });
  page = [
    message(1, { from: 'unsupported-address' }),
    message(2),
    message(3, { to: [inbox, 'unsupported-address'] }),
    message(4, { to: ['fictional\0@example.invalid'] }),
  ];
  const cursor = async () => (await db.query('SELECT cursor FROM managed_mail_inbox_cursor WHERE tenant_id=$1', [tenant])).rows[0]?.cursor;
  const receipts = async () => (await db.query(
    'SELECT provider_id, tenant_id, outcome FROM mail_received WHERE provider_id=ANY($1) ORDER BY provider_id',
    [page.map(mail => 'ses:' + mail.receipt_id)])).rows;
  const tickets = async () => (await db.query('SELECT subject FROM tickets WHERE subject=ANY($1)', [page.map(mail => mail.subject)])).rows;
  const messages = async () => (await db.query('SELECT body FROM messages WHERE body=ANY($1)', [page.map(mail => mail.text)])).rows;
  const tick = () => automationTick(automationRequest({ authorization: automationAuthorization() }));
  try {
    await db.query('INSERT INTO managed_mail_inbox_cursor(tenant_id,cursor) VALUES($1,$2) ON CONFLICT(tenant_id) DO UPDATE SET cursor=EXCLUDED.cursor', [tenant, nextPage]);
    // Fail the cursor write after the receipt and ticket writes have run.
    await db.query(`
      CREATE FUNCTION fail_inbox_cursor_write() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'Synthetic serialization failure' USING ERRCODE = '40001';
      END;
      $$;
      CREATE TRIGGER fail_inbox_cursor_write BEFORE UPDATE ON managed_mail_inbox_cursor
      FOR EACH ROW EXECUTE FUNCTION fail_inbox_cursor_write();
    `);
    try {
      await assert.rejects(tick(), { message: 'Managed inbox poll did not complete.' });
      assert.equal(await cursor(), nextPage);
      assert.deepEqual(await receipts(), []);
      assert.deepEqual(await tickets(), []);
      assert.deepEqual(await messages(), []);
    } finally {
      await db.query('DROP TRIGGER fail_inbox_cursor_write ON managed_mail_inbox_cursor');
      await db.query('DROP FUNCTION fail_inbox_cursor_write()');
    }

    assert.equal((await tick()).status, 200);
    assert.equal(await cursor(), pageCursor);
    const nextPoll = paths.length;
    assert.equal((await tick()).status, 200);
    assert.deepEqual(paths.slice(nextPoll).filter(([, path]) => path.endsWith('/inbox')).map(([, , query]) => query),
      ['?cursor=' + pageCursor]);
    // The fixture has returned to the original page. Replaying it must be idempotent.
    assert.equal((await tick()).status, 200);
    assert.deepEqual(await receipts(), page.map((mail, index) => ({
      provider_id: 'ses:' + mail.receipt_id, tenant_id: index === 3 ? null : tenant,
      outcome: index === 1 || index === 2 ? 'imported' : 'rejected-address',
    })));
    assert.deepEqual((await tickets()).map(row => row.subject).sort(), [page[1].subject, page[2].subject]);
    assert.deepEqual((await messages()).map(row => row.body).sort(), [page[1].text, page[2].text]);
    assert.equal((await db.query('SELECT 1 FROM mail_intake WHERE provider_id=ANY($1)',
      [page.map(mail => 'ses:' + mail.receipt_id)])).rowCount, 0);
  } finally {
    delete process.env.RESOLVE_INBOUND_WORKSPACE;
    page = originalPage;
    pageCursor = null;
  }
});

test('scheduled inbox attributes address rejections to recipient workspaces or the shared inbox', async () => {
  const db = database();
  const otherTenant = people.businesses.harbor;
  const originalPage = page;
  pageCursor = 'syntheticrejectioncursor';
  process.env.RESOLVE_INBOUND_WORKSPACE = people.users.customer.workspace;
  const message = (number, to) => ({
    receipt_id: 'syntheticscope' + number, from: 'unsupported-address', to,
    subject: 'Fictional rejection', text: 'Fictional rejection body',
    sender_authenticated: true, text_truncated: false, headers: {},
  });
  page = [
    message('001', [replyAddress, 'unsupported-recipient']),
    message('002', [inbox]),
    message('003', ['unsupported-recipient']),
  ];
  const receipts = async () => (await db.query(
    'SELECT provider_id, tenant_id, outcome FROM mail_received WHERE provider_id=ANY($1) ORDER BY provider_id',
    [page.map(mail => 'ses:' + mail.receipt_id)])).rows;
  const tick = workspace => automationTick(automationRequest({ authorization: automationAuthorization(workspace) }, workspace));
  const shared = { provider_id: 'ses:syntheticscope003', tenant_id: null, outcome: 'rejected-address' };
  try {
    for (const workspace of [otherTenant, tenant]) {
      await db.query('INSERT INTO managed_mail_inbox_cursor(tenant_id,cursor) VALUES($1,$2) ON CONFLICT(tenant_id) DO UPDATE SET cursor=EXCLUDED.cursor', [workspace, nextPage]);
    }
    assert.equal((await tick(otherTenant)).status, 200);
    assert.equal((await db.query('SELECT cursor FROM managed_mail_inbox_cursor WHERE tenant_id=$1', [otherTenant])).rows[0].cursor, pageCursor);
    assert.deepEqual(await receipts(), [shared]);

    assert.equal((await tick(tenant)).status, 200);
    assert.deepEqual(await receipts(), [
      { provider_id: 'ses:syntheticscope001', tenant_id: tenant, outcome: 'rejected-address' },
      { provider_id: 'ses:syntheticscope002', tenant_id: tenant, outcome: 'rejected-address' },
      shared,
    ]);
  } finally {
    delete process.env.RESOLVE_INBOUND_WORKSPACE;
    page = originalPage;
    pageCursor = null;
  }
});
