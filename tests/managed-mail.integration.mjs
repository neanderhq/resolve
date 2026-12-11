import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn } from 'node:child_process';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { registerHooks } from 'node:module';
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
let holdNext, pendingPost, holdRecovery, conflictNext, page, nextSend = { status: 'queued' };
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
    return reply(200, cursor === nextPage ? { messages: page, cursor: null } : { messages: [], cursor: nextPage });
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
  if (holdRecovery && input.to.startsWith('busy-recovery-')) await holdRecovery();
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
  legacyTicket = await createTicket('Legacy conversation');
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
  assert.equal(sent.subject, 'Resolve: Legacy conversation');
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
  const url = process.env.APP_ORIGIN + '/api/automation/tick?tenant=' + tenant;
  const signer = createHmac('sha256', process.env.RESOLVE_AUTOMATION_KEY);
  const authorization = 'Bearer ' + signer.update('resolve:automation:' + process.env.APP_ORIGIN + ':' + tenant).digest('hex');
  const request = headers => new Request(url, { method: 'POST', headers });
  assert.equal((await automationTick(request({}))).status, 401);
  assert.equal((await lookup()).status, 'queued');
  assert.equal((await automationTick(request({ authorization }))).status, 200);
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

test('unmatched recovery requests leave managed delivery capacity for an eligible account', {timeout:10000}, async t => {
  const hooks=registerHooks({
    resolve(specifier, context, next) { return next(specifier==='next/server'?'next/server.js':specifier,context); },
  });
  t.after(()=>hooks.deregister());
  const {POST}=await import('../app/api/actions/[operation]/route.ts');
  const {NextRequest}=await import('next/server.js');
  const scope=new AsyncLocalStorage();
  const release=Promise.withResolvers(), started=Promise.withResolvers();
  const db=database(), query=db.query.bind(db);
  let pendingLookups=0;
  t.mock.method(db,'query',(...args)=>{
    if(scope.getStore()!=='unknown'||!String(args[0]).startsWith('SELECT u.id,u.tenant_id'))return query(...args);
    if(++pendingLookups===8)started.resolve();
    return release.promise.then(()=>query(...args));
  });
  const post=address=>POST(new NextRequest(process.env.APP_ORIGIN+'/api/actions/recover',{
    method:'POST',headers:{origin:process.env.APP_ORIGIN},
    body:new URLSearchParams({workspace:people.users.agent.workspace,email:address}),
  }),{params:Promise.resolve({operation:'recover'})});
  const unknown=Array.from({length:8},(_,i)=>scope.run('unknown',()=>post(`unmatched-mail-${i}@example.invalid`)));
  try {
    await Promise.race([started.promise,Promise.all(unknown).then(()=>assert.fail('Expected unmatched lookups to wait'))]);
    const before=sends.size;
    const eligible=await post(people.users.agent.email);
    assert.equal(eligible.status,200,await eligible.clone().text());
    assert.equal(sends.size,before+1);
    release.resolve();
    for(const response of await Promise.all(unknown)) {
      assert.equal(response.status,200);
      assert.deepEqual(await response.json(),await eligible.clone().json());
    }
    assert.equal(sends.size,before+1);
  } finally {
    release.resolve();
    await Promise.allSettled(unknown);
  }
});

test('overlapping recovery requests for one recipient leave connections free for sign-in',{timeout:10000},async t=>{
  const hooks=registerHooks({
    resolve(specifier,context,next){return next(specifier==='next/server'?'next/server.js':specifier,context);},
  });
  t.after(()=>hooks.deregister());
  const {POST}=await import('../app/api/actions/[operation]/route.ts');
  const {NextRequest}=await import('next/server.js');
  const action=(operation,input)=>POST(new NextRequest(process.env.APP_ORIGIN+'/api/actions/'+operation,{
    method:'POST',headers:{origin:process.env.APP_ORIGIN},body:new URLSearchParams(input),
  }),{params:Promise.resolve({operation})});
  const started=Promise.withResolvers(), release=Promise.withResolvers();
  holdRecovery=()=>{started.resolve();return release.promise;};
  const account=people.users.agent;
  const target={workspace:account.workspace,email:'busy-recovery-single@example.invalid'};
  await database().query("INSERT INTO users(id,tenant_id,name,email,role) VALUES($1,$2,'Recovery fixture',$3,'customer')",
    [randomUUID(),account.tenant,target.email]);
  const waiting=action('recover',target);
  const active=[];
  try {
    await Promise.race([started.promise,waiting.then(()=>assert.fail('Expected a held recovery dispatch'))]);
    for(let i=0;i<8;i++)active.push(action('recover',target));
    const independent=people.users.otherAdmin;
    const response=await action('login',{workspace:independent.workspace,email:independent.email,password:people.password});
    assert.equal(response.status,200);
    assert.ok(response.headers.get('set-cookie'));
    for(const duplicate of await Promise.all(active))assert.equal(duplicate.status,200);
  } finally {
    holdRecovery=undefined;
    release.resolve();
    await Promise.allSettled([waiting,...active]);
  }
  assert.equal((await waiting).status,200);
});

test('busy managed recovery queues valid requests and preserves the normal response', {timeout:10000}, async t => {
  const hooks=registerHooks({
    resolve(specifier, context, next) { return next(specifier==='next/server'?'next/server.js':specifier,context); },
  });
  t.after(()=>hooks.deregister());
  const {POST}=await import('../app/api/actions/[operation]/route.ts');
  const {NextRequest}=await import('next/server.js');
  const release=Promise.withResolvers(), started=Promise.withResolvers();
  const db=database();
  const addresses=Array.from({length:4},(_,i)=>`busy-recovery-${i}@example.invalid`);
  const target=people.users.agent.workspace;
  const {rows:[business]}=await db.query('SELECT id FROM businesses WHERE slug=$1',[target]);
  for(const address of addresses){
    await db.query("INSERT INTO users(id,tenant_id,name,email,role) VALUES($1,$2,'Recovery fixture',$3,'customer')",
      [randomUUID(),business.id,address]);
  }
  let occupied=0;
  holdRecovery=()=>{
    if(++occupied===3)started.resolve();
    return release.promise;
  };
  const post=address=>POST(new NextRequest(process.env.APP_ORIGIN+'/api/actions/recover',{
    method:'POST',headers:{origin:process.env.APP_ORIGIN},
    body:new URLSearchParams({workspace:target,email:address}),
  }),{params:Promise.resolve({operation:'recover'})});
  const waiting=addresses.slice(0,3).map(post);
  try {
    await Promise.race([started.promise,Promise.all(waiting).then(()=>assert.fail('Expected immediate dispatch slots to be occupied'))]);
    const address=addresses[3];
    const account=people.users.otherAdmin;
    const login=await POST(new NextRequest(process.env.APP_ORIGIN+'/api/actions/login',{
      method:'POST',headers:{origin:process.env.APP_ORIGIN},
      body:new URLSearchParams({workspace:account.workspace,email:account.email,password:people.password}),
    }),{params:Promise.resolve({operation:'login'})});
    assert.equal(login.status,200,await login.clone().text());
    assert.ok(login.headers.get('set-cookie'));
    const [known,unknown]=await Promise.all([post(address),post('missing-busy-recovery@example.invalid')]);
    assert.equal(known.status,200);
    assert.equal(unknown.status,200);
    assert.deepEqual(await known.json(),await unknown.json());
    const {rows:[queued]}=await db.query('SELECT id,status FROM managed_mail_jobs WHERE recipient=$1',[address]);
    assert.equal(queued?.status,'unconfirmed');
    assert.equal(sends.has(queued.id),false);
    release.resolve();
    for(const response of await Promise.all(waiting))assert.equal(response.status,200);
    await runManagedMail(business.id);
    assert.equal(sends.has(queued.id),true);
  } finally {
    holdRecovery=undefined;
    release.resolve();
    await Promise.allSettled(waiting);
  }
});

test('recovery is queued while the requester has a workspace read in progress', {timeout:10000}, async () => {
  const db=database();
  const account=people.users.agent;
  const userId=randomUUID();
  const address='recovery-during-workspace-read@example.invalid';
  await db.query("INSERT INTO users(id,tenant_id,name,email,role) VALUES($1,$2,'Recovery reader',$3,'customer')",
    [userId,account.tenant,address]);
  const read=await db.connect();
  try {
    await read.query('BEGIN');
    await read.query('SELECT id FROM users WHERE id=$1 FOR SHARE',[userId]);
    await requestRecovery({workspace:account.workspace,email:address});
    const {rows:[queued]}=await db.query('SELECT id,status FROM managed_mail_jobs WHERE recipient=$1',[address]);
    assert.equal(queued?.status,'unconfirmed');
    assert.equal(sends.has(queued.id),false);
  } finally {
    await read.query('ROLLBACK');
    read.release();
  }
  await runManagedMail(account.tenant);
  const {rows:[queued]}=await db.query('SELECT id FROM managed_mail_jobs WHERE recipient=$1',[address]);
  assert.equal(sends.has(queued.id),true);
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
  assert.ok(!saved.messages.some(item => page.slice(1).some(mail => mail.text === item.body)));
  assert.equal(saved.files.length, 1);
  await assert.rejects(ticketData(uses.otherCustomer, activeTicket), { status: 404 });
  assert.deepEqual((await database().query("SELECT outcome FROM mail_received WHERE provider_id LIKE 'ses:%' ORDER BY provider_id")).rows.map(row => row.outcome),
    ['imported', 'triage', 'triage', 'suppressed-automatic', 'triage']);
  assert.equal((await database().query('SELECT count(*)::int AS n FROM mail_intake WHERE tenant_id=$1', [tenant])).rows[0].n, 3);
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
