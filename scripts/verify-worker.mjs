import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { promisify } from 'node:util';
import { database, closeDatabase } from '../lib/db.ts';
import { signIn } from '../lib/auth.ts';
import { uploadFile, downloadFile } from '../lib/files.ts';
import { ticketData, mutate as submit } from '../lib/resolve.ts';
import { SESSION_COOKIE } from '../lib/security.ts';
import { mutate } from '../tests/ticket-actions.mjs';
import { fixtures } from './fixtures.mjs';
import { migrate } from './migrate.mjs';

const execute = promisify(execFile), image = process.env.NEANDER_TEMPLATE_IMAGE || 'neander-app-starter:ci';
const name = 'resolve-worker-check-' + randomUUID(), network = name + '-net', db = name + '-db';
const password = randomBytes(24).toString('hex'), workerPassword = randomBytes(24).toString('hex'), workers = [];
const attempts = [], accepted = new Map(), held = [];
let mode = 'hold', failingRecipient;
const server = createServer(async (request, response) => {
  try {
    let body = '';
    for await (const chunk of request) { body += chunk; assert.ok(body.length < 100000); }
    const key = request.headers['idempotency-key'], payload = JSON.parse(body);
    assert.equal(request.method, 'POST'); assert.match(key, /^[a-f0-9-]{36}$/);
    attempts.push({ key, body, payload });
    if (mode === 'fail-cc' && payload.to[0] === failingRecipient) { response.writeHead(503).end(); return; }
    if (accepted.has(key)) assert.equal(accepted.get(key).body, body);
    else accepted.set(key, { body, id: randomUUID() });
    if (mode === 'hold') { held.push(response); return; }
    response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ id: accepted.get(key).id }));
  } catch { response.writeHead(500).end(); }
});
async function until(predicate, label) {
  for (let attempt = 0; attempt < 150; attempt++) { if (await predicate()) return; await setTimeout(100); }
  assert.fail(label);
}
async function launch(confirm = true, receivingDomain = true) {
  const worker = name + '-' + workers.length;
  workers.push(worker);
  await execute('docker', ['run', '--detach', '--name', worker, '--network', network, '--add-host', 'host.docker.internal:host-gateway',
    '--mount', `type=bind,source=${resolve('tests/worker-fetch.mjs')},target=/test/worker-fetch.mjs,readonly`,
    '-e', `DATABASE_URL=postgres://resolve_mail_worker:${workerPassword}@${db}:5432/resolve_synthetic`,
    '-e', 'APP_ORIGIN=https://resolve.example.invalid', '-e', 'RESOLVE_ISOLATED_TEST=1',
    '-e', 'RESEND_API_KEY=synthetic-worker-only', '-e', 'EMAIL_FROM=Resolve <support@example.invalid>',
    ...(receivingDomain ? ['-e', 'RESEND_RECEIVING_DOMAIN=mail.example.invalid'] : []), '-e', `WORKER_TEST_STUB=http://host.docker.internal:${server.address().port}`,
    image, 'node', '--import', '/test/worker-fetch.mjs', 'scripts/dispatch-mail.mjs', ...(confirm ? ['--confirm-dispatch'] : [])]);
  return worker;
}
async function finish(worker, expected = 0) {
  const result = await execute('docker', ['wait', worker]);
  assert.equal(Number(result.stdout.trim()), expected, 'Packaged worker exit status');
}
async function run(expected = 0) { await finish(await launch(), expected); }
try {
  await new Promise(resolveReady => server.listen(0, '0.0.0.0', resolveReady));
  execFileSync('docker', ['network', 'create', network], { stdio: 'pipe' });
  execFileSync('docker', ['run', '--detach', '--name', db, '--network', network, '-e', `POSTGRES_PASSWORD=${password}`, '-e', 'POSTGRES_DB=resolve_synthetic', '--publish', '127.0.0.1::5432', 'postgres:17-alpine'], { stdio: 'pipe' });
  await until(() => spawnSync('docker', ['exec', db, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'resolve_synthetic'], { stdio: 'pipe' }).status === 0, 'Postgres readiness');
  const port = JSON.parse(execFileSync('docker', ['inspect', db], { encoding: 'utf8' }))[0].NetworkSettings.Ports['5432/tcp'][0].HostPort;
  process.env.DATABASE_URL = `postgres://postgres:${password}@127.0.0.1:${port}/resolve_synthetic`;
  process.env.RESOLVE_ISOLATED_TEST = '1'; process.env.APP_ORIGIN = 'https://resolve.example.invalid';
  await migrate();
  const fixture = await fixtures(), sessions = {};
  for (const key of ['admin', 'agent', 'customer', 'colleague', 'otherCustomer']) sessions[key] = await signIn({ ...fixture.users[key], password: fixture.password });
  await database().query(`CREATE ROLE resolve_mail_worker LOGIN PASSWORD '${workerPassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`);
  await database().query(`GRANT CONNECT ON DATABASE resolve_synthetic TO resolve_mail_worker;
    GRANT USAGE ON SCHEMA public TO resolve_mail_worker;
    GRANT SELECT ON mail_outbox,tickets,messages,ticket_cc,ticket_user_grants,mail_reply_routes,mail_events TO resolve_mail_worker;
    GRANT SELECT(id,tenant_id,email,active,role,organization_id) ON users TO resolve_mail_worker;
    GRANT SELECT(tenant_id,group_id,user_id) ON group_members TO resolve_mail_worker;
    GRANT SELECT(tenant_id,ticket_id,organization_id) ON ticket_organization_grants TO resolve_mail_worker;
    GRANT SELECT(id,tenant_id,ticket_id,message_id,filename,archived_at) ON attachments TO resolve_mail_worker;
    GRANT UPDATE ON mail_outbox TO resolve_mail_worker;
    GRANT INSERT,UPDATE ON mail_reply_routes TO resolve_mail_worker`);
  const permissions = (await database().query(`SELECT has_table_privilege('resolve_mail_worker','recovery_tokens','SELECT') recovery,
    has_table_privilege('resolve_mail_worker','messages','UPDATE') edit,has_schema_privilege('resolve_mail_worker','public','CREATE') ddl,
    has_column_privilege('resolve_mail_worker','users','password_hash','SELECT') passwords,
    has_column_privilege('resolve_mail_worker','attachments','content','SELECT') bytes`)).rows[0];
  assert.deepEqual(permissions, { recovery: false, edit: false, ddl: false, passwords: false, bytes: false });
  await finish(await launch(false), 1); assert.equal(attempts.length, 0);
  async function create(requester = fixture.users.customer) {
    return (await mutate(sessions.admin, 'create-ticket', { requester_id: requester.id, group_id: fixture.groups.cedar, subject: 'Packaged worker synthetic', body: 'Public intake' })).split('/').pop();
  }
  async function reply(ticket, body) { await mutate(sessions.agent, 'reply', { ticket_id: ticket, body }); }
  const ticket = await create();
  await reply(ticket, 'Immutable public worker reply');
  await mutate(sessions.agent, 'note', { ticket_id: ticket, body: 'PRIVATE WORKER NOTE' });
  const data = await ticketData(sessions.agent, ticket), message = data.messages.find(message => message.body === 'Immutable public worker reply');
  const file = { filename: 'worker-public.txt', type: 'text/plain', content: Buffer.from('Exact worker file\n') };
  const upload = { ticket, message: message.id, id: randomUUID(), file };
  const publicFile = await uploadFile(sessions.agent, upload);
  const privateFile = await uploadFile(sessions.agent, { ...upload, id: randomUUID(), message: data.messages.find(message => message.private).id, file: { ...file, filename: 'private-worker.txt' } });
  const crashed = await launch();
  await until(() => held.length === 1, 'Provider request after committed lease');
  const first = attempts[0], claimed = (await database().query('SELECT * FROM mail_outbox WHERE id=$1', [first.key])).rows[0];
  const route = (await database().query('SELECT token FROM mail_reply_routes WHERE ticket_id=$1 AND recipient_id=$2', [ticket, fixture.users.customer.id])).rows[0];
  assert.match(route.token, /^[a-f0-9]{48}$/);
  assert.equal(first.payload.reply_to, `reply+${route.token}@mail.example.invalid`);
  assert.equal(claimed.payload.replyTo, first.payload.reply_to);
  assert.deepEqual(first.payload.headers, { 'X-Resolve-Loop': 'outbound', 'Auto-Submitted': 'auto-generated' });
  assert.equal(claimed.attempts, 1); assert.ok(claimed.lease_token); assert.ok(claimed.lease_until > new Date());
  assert.equal(claimed.state, 'queued'); assert.ok(claimed.payload);
  assert.ok(first.payload.text.includes(`/api/files/${publicFile}`));
  assert.equal(claimed.payload.html, first.payload.html);
  assert.ok(first.payload.html.includes('Immutable public worker reply'));
  assert.ok(first.payload.html.includes(`/api/files/${publicFile}`));
  assert.ok(!first.body.includes(privateFile) && !first.body.includes('PRIVATE') && !first.body.includes('private-worker.txt'));
  execFileSync('docker', ['kill', '--signal', 'KILL', crashed], { stdio: 'pipe' });
  await finish(crashed, 137); held.splice(0).forEach(response => response.destroy());
  mode = 'accept';
  await run(); assert.equal(attempts.length, 1, 'Active committed lease prevents retry');
  await database().query("UPDATE mail_outbox SET lease_until=now()-interval '1 second' WHERE id=$1", [first.key]);
  await database().query("UPDATE tickets SET subject='Changed after crash' WHERE id=$1", [ticket]);
  await uploadFile(sessions.agent, { ...upload, id: randomUUID(), file: { ...file, filename: 'late-public.txt' } });
  await Promise.all([run(), run()]);
  assert.equal(attempts.length, 2); assert.equal(accepted.size, 1);
  assert.equal(attempts[1].key, first.key); assert.equal(attempts[1].body, first.body);
  const recovered = (await database().query('SELECT * FROM mail_outbox WHERE id=$1', [first.key])).rows[0];
  assert.equal(recovered.state, 'accepted'); assert.equal(recovered.attempts, 2); assert.deepEqual(recovered.payload, claimed.payload);
  await run(); assert.equal(attempts.length, 2, 'Duplicate scheduled job does not resend');
  console.log('PASS: packaged worker confirmation, least-privilege role, committed lease, process SIGKILL, active lease, restart, immutable payload/key and duplicate jobs.');
  const outboundTicket = await create();
  await reply(outboundTicket, 'Outbound-only packaged worker reply');
  const beforeOutbound = attempts.length;
  await finish(await launch(true, false));
  assert.equal(attempts.length, beforeOutbound + 1);
  const outbound = attempts[beforeOutbound];
  assert.ok(!Object.hasOwn(outbound.payload, 'reply_to'), 'Outbound-only provider payload omits Reply-To');
  assert.deepEqual(outbound.payload.to, [fixture.users.customer.email]);
  assert.equal(outbound.payload.from, 'Neander Customer Help Desk <support@example.invalid>');
  assert.ok(outbound.payload.text.includes('Outbound-only packaged worker reply'));
  const outboundStored = (await database().query('SELECT * FROM mail_outbox WHERE id=$1', [outbound.key])).rows[0];
  assert.equal(outboundStored.ticket_id, outboundTicket);
  assert.equal(outboundStored.state, 'accepted'); assert.equal(outboundStored.attempts, 1);
  assert.ok(!Object.hasOwn(outboundStored.payload, 'replyTo'));
  await finish(await launch(true, false));
  await run();
  assert.equal(attempts.length, beforeOutbound + 1, 'Duplicate jobs with or without a domain do not resend outbound-only mail');
  console.log('PASS: packaged dispatch command without receiving domain accepts outgoing mail, omits Reply-To and does not resend.');
  const web = name + '-web'; workers.push(web);
  await execute('docker', ['run', '--detach', '--name', web, '--network', network,
    '-e', `DATABASE_URL=postgres://postgres:${password}@${db}:5432/resolve_synthetic`,
    '-e', 'APP_ORIGIN=https://resolve.example.invalid', '--publish', '127.0.0.1::8080', image]);
  const webPort = JSON.parse(execFileSync('docker', ['inspect', web], { encoding: 'utf8' }))[0].NetworkSettings.Ports['8080/tcp'][0].HostPort;
  const origin = `http://127.0.0.1:${webPort}`;
  await until(async () => { try { return (await fetch(origin + '/api/health')).ok; } catch { return false; } }, 'Packaged file HTTP readiness');
  const download = (file, session) => fetch(`${origin}/api/files/${file}`, { headers: session ? { Cookie: `${SESSION_COOKIE}=${sessions[session]}` } : {} });
  assert.equal((await download(publicFile)).status, 401);
  assert.equal((await download(publicFile, 'otherCustomer')).status, 404);
  assert.equal((await download(privateFile, 'customer')).status, 404);
  const publicDownload = await download(publicFile, 'customer');
  assert.equal(publicDownload.status, 200); assert.equal(publicDownload.headers.get('cache-control'), 'private, no-store');
  assert.equal(publicDownload.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await publicDownload.arrayBuffer()), file.content);
  assert.equal((await download(privateFile, 'agent')).status, 200);
  const customerPage = await fetch(`${origin}/tickets/${ticket}`, { headers: { Cookie: `${SESSION_COOKIE}=${sessions.customer}` } });
  assert.equal(customerPage.status, 200);
  const customerHtml = await customerPage.text();
  assert.ok(!customerHtml.includes(privateFile) && !customerHtml.includes('private-worker.txt') && !customerHtml.includes('PRIVATE WORKER NOTE'));
  await mutate(sessions.admin, 'ticket-grant', { ticket_id: ticket, kind: 'user', target_id: fixture.users.colleague.id });
  const current = (await ticketData(sessions.admin, ticket)).ticket;
  await submit(sessions.admin, 'participant', { ticket_id: ticket, actor_id: fixture.users.admin.id, version: current.version, user_id: fixture.users.colleague.id });
  await reply(ticket, 'Retry revocation probe');
  assert.equal((await download(publicFile, 'colleague')).status, 200);
  mode = 'fail-cc'; failingRecipient = fixture.users.colleague.email;
  await run(1);
  assert.equal(attempts.findLast(attempt => attempt.payload.to[0] === fixture.users.customer.email).payload.reply_to, first.payload.reply_to, 'Configured routing reuses the original recipient token');
  const cc = (await database().query("SELECT * FROM mail_outbox WHERE ticket_id=$1 AND recipient_id=$2 AND state='failed'", [ticket, fixture.users.colleague.id])).rows[0];
  assert.ok(cc?.payload); assert.equal(cc.attempts, 1);
  const beforeRevocation = attempts.length;
  await mutate(sessions.admin, 'ticket-grant', { ticket_id: ticket, kind: 'user', target_id: fixture.users.colleague.id, remove: 'yes' });
  await run(); assert.equal(attempts.length, beforeRevocation);
  assert.equal((await database().query('SELECT state FROM mail_outbox WHERE id=$1', [cc.id])).rows[0].state, 'suppressed');
  await assert.rejects(downloadFile(sessions.colleague, publicFile), error => error.status === 404);
  assert.equal((await download(publicFile, 'colleague')).status, 404);
  const inactiveTicket = await create(fixture.users.individual);
  await reply(inactiveTicket, 'Never deliver to revoked requester');
  await mutate(sessions.admin, 'deactivate-contact', { id: fixture.users.individual.id });
  await run(); assert.equal(attempts.length, beforeRevocation);
  assert.equal((await database().query('SELECT state FROM mail_outbox WHERE ticket_id=$1', [inactiveTicket])).rows[0].state, 'suppressed');
  console.log('PASS: packaged worker provider failure exits nonzero; revoked CC before retry and inactive requester before send are suppressed; real HTTP file downloads enforce sign-in/business/privacy/revocation and exact bytes; customer HTML excludes private files. No live email.');
} catch (error) {
  console.error('Packaged worker regression failed. ' + (error.stack?.split('\n').find(line => line.trim().startsWith('at '))?.trim() || 'Check isolated Docker infrastructure.'));
  process.exitCode = 1;
} finally {
  held.forEach(response => response.destroy()); server.closeAllConnections();
  await new Promise(resolveClosed => server.close(resolveClosed));
  await closeDatabase();
  for (const container of [...workers, db]) if (spawnSync('docker', ['rm', '--force', '--volumes', container], { stdio: 'pipe' }).status !== 0) { console.error('Worker test container cleanup failed.'); process.exitCode = 1; }
  if (spawnSync('docker', ['network', 'rm', network], { stdio: 'pipe' }).status !== 0) { console.error('Worker test network cleanup failed.'); process.exitCode = 1; }
}
