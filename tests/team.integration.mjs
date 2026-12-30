import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import sharp from 'sharp';
import { changePassword, invitationState, resetPassword, signIn } from '../lib/auth.ts';
import { closeDatabase, database, transaction } from '../lib/db.ts';
import { helpData } from '../lib/knowledge.ts';
import { runManagedMail } from '../lib/managed-mail-automation.ts';
import { authorized, directory, issueInvitation, ticketData } from '../lib/resolve.ts';
import { GET as logoRoute } from '../app/api/logo/[version]/route.ts';
import { fixtures, requireIsolatedDatabase } from '../scripts/fixtures.mjs';
import { migrate } from '../scripts/migrate.mjs';
import { mutate } from './ticket-actions.mjs';

const inbox = 'app-cccccccccccccccccccccccc-published@inbox.example.invalid', sent = [], waiting = [], uses = {};
let server, people, tenant, refuse = false;
const query = async (text, values = []) => (await database().query(text, values)).rows;
const rejected = (promise, status, words) => assert.rejects(promise, error => { assert.equal(error.status, status, error.message); if (words) assert.match(error.message, words); return true; });
const run = () => runManagedMail(tenant);
const person = async (email, key = 'admin') => (await directory(uses[key])).contacts.find(item => item.email === email);
const tokenOf = mail => mail.text.match(/#token=([a-f0-9]+)/)[1];
const create = async (extra = {}) => (await mutate(uses.admin, 'create-ticket', { requester_id: people.users.customer.id, subject: 'Pass me on', body: 'Text', ...extra })).split('/').pop();
const picture = async color => (await sharp({ create: { width: 64, height: 64, channels: 4, background: color } }).png().toBuffer()).toString('base64');

before(async () => {
  requireIsolatedDatabase();
  await database().query('CREATE SCHEMA team_synthetic');
  await closeDatabase();
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.set('options', '-csearch_path=team_synthetic');
  process.env.DATABASE_URL = url.href;
  await migrate();
  people = await fixtures(); tenant = people.businesses.cedar;
  for (const key of ['admin', 'manager', 'agent', 'customer', 'outsideAgent', 'otherAdmin']) uses[key] = await signIn({ ...people.users[key], password: people.password });
  Object.assign(process.env, { AWS_ACCESS_KEY_ID: 'fixture', AWS_SECRET_ACCESS_KEY: 'synthetic-loopback-key', AWS_REGION: 'us-east-1', RESOLVE_AUTOMATION_KEY: randomBytes(32).toString('hex'),
    NEANDER_EMAIL_INBOUND_ADDRESS: inbox, NEANDER_EMAIL_FROM: 'Help desk <help@sender.example.invalid>', RESOLVE_INBOUND_WORKSPACE: people.users.customer.workspace });
  server = createServer(async (request, response) => {
    let body = '';
    for await (const part of request) body += part;
    const reply = (value, status = 200) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    if (request.url.includes('/v1/inbox')) return reply({ messages: waiting.splice(0, 20), cursor: null });
    if (request.method === 'POST') { if (refuse) return reply({ error: { code: 'invalid_request' } }, 400); sent.push(JSON.parse(body)); }
    reply({ status: 'accepted', provider_message_id: 'synthetic' });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  process.env.NEANDER_EMAIL_API_URL = 'http://127.0.0.1:' + server.address().port;
});
beforeEach(async () => { refuse = false; await run(); sent.length = 0; await database().query('DELETE FROM rate_limits').catch(() => {}); });
after(async () => { server?.closeAllConnections(); server?.close(); await closeDatabase(); });

test('a new colleague joins from the email, signed in at once, and only the newest invitation works', async () => {
  const email = 'nora@example.invalid';
  await mutate(uses.admin, 'contact', { name: 'Nora Lind', email, role: 'agent', invite: 'yes' });
  assert.equal(sent.length, 1); assert.equal(sent[0].to, email);
  assert.match(sent[0].subject, /invited/); assert.doesNotMatch(sent[0].text + sent[0].html, /workspace|synthetic-cedar/, 'Nobody has to know a workspace name');
  const nora = await person(email);
  assert.equal(nora.invite, 'sent');
  assert.equal((await person(email, 'manager'))?.invite ?? null, null, 'Only administrators see where an invitation stands');
  const [{ days }] = await query("SELECT round(extract(epoch FROM expires_at-now())/86400)::int days FROM recovery_tokens WHERE user_id=$1 AND used_at IS NULL", [nora.id]);
  assert.equal(days, 7);
  // Again by email, then as a link: each ends the one before.
  assert.equal(await issueInvitation(uses.admin, { user_id: nora.id, by: 'email' }), null);
  assert.equal(sent.length, 2);
  await rejected(resetPassword({ token: tokenOf(sent[0]), password: 'a-long-first-password' }), 400);
  for (const key of ['agent', 'manager', 'customer']) await rejected(issueInvitation(uses[key], { user_id: nora.id, by: 'email' }), 403);
  await rejected(issueInvitation(uses.otherAdmin, { user_id: nora.id, by: 'email' }), 404);
  assert.match((await invitationState({ token: tokenOf(sent[0]) })).ended, /already used or replaced/);
  await rejected(resetPassword({ token: tokenOf(sent[0]), password: 'a-long-first-password', invitation: 'yes' }), 400, /^This invitation was already used/);
  const [{ company }] = await query('SELECT name company FROM businesses WHERE id=$1', [tenant]);
  assert.deepEqual(await invitationState({ token: tokenOf(sent[1]) }), { company }, 'Looking does not use the link up');
  assert.deepEqual(Object.keys(await invitationState({ token: 'a'.repeat(64) })), ['ended']); await rejected(invitationState({ token: '' }), 400);
  const session = await resetPassword({ token: tokenOf(sent[1]), password: 'a-long-first-password' });
  assert.equal((await transaction(client => authorized(client, session))).email, email);
  await rejected(resetPassword({ token: tokenOf(sent[1]), password: 'another-long-password' }), 400);
  await rejected(issueInvitation(uses.admin, { user_id: nora.id, by: 'email' }), 404);
  assert.equal((await person(email)).can_invite, false);
  assert.match((await invitationState({ token: tokenOf(sent[1]) })).ended, /already used/);
  const records = await query('SELECT kind,detail,actor_id FROM operation_events WHERE resource_id=$1 ORDER BY id', [nora.id]);
  assert.deepEqual(records.map(row => row.kind), ['person-add', 'invite-email', 'invite-email']);
  assert.equal(records[0].detail.role, 'agent'); assert.equal(records[0].actor_id, people.users.admin.id);
  // Then an administrator changes the role.
  await mutate(uses.admin, 'change-role', { id: nora.id, from: 'agent', role: 'manager' });
  assert.equal((await transaction(client => authorized(client, session))).role, 'manager');
});

test('an invitation that the mail service refuses, or that is over, says so', async () => {
  refuse = true;
  await mutate(uses.admin, 'contact', { name: 'Wrong Address', email: 'wrong@example.invalid', role: 'customer', invite: 'yes' });
  assert.equal((await person('wrong@example.invalid')).invite, 'failed');
  refuse = false;
  const { id } = await person('wrong@example.invalid');
  const path = await issueInvitation(uses.admin, { user_id: id, by: 'link' }), link = path.split('token=')[1];
  assert.match(path, /^\/accept#token=/);
  assert.equal((await person('wrong@example.invalid')).invite, 'link');
  await query("UPDATE recovery_tokens SET expires_at=expires_at-interval '8 days' WHERE user_id=$1", [id]);
  assert.equal((await person('wrong@example.invalid')).invite, 'over');
  assert.match((await invitationState({ token: link })).ended, /too old/);
});

test('roles change only by an administrator, never from an old view, and never for customers', async () => {
  const { id } = people.users.agent;
  for (const key of ['agent', 'manager', 'customer']) await rejected(mutate(uses[key], 'change-role', { id, from: 'agent', role: 'admin' }), 403);
  await rejected(mutate(uses.otherAdmin, 'change-role', { id, from: 'agent', role: 'admin' }), 404);
  await rejected(mutate(uses.admin, 'change-role', { id, from: 'manager', role: 'admin' }), 409);
  await rejected(mutate(uses.admin, 'change-role', { id, from: 'agent', role: 'customer' }), 400);
  await rejected(mutate(uses.admin, 'change-role', { id: people.users.customer.id, from: 'customer', role: 'agent' }), 409);
  await rejected(mutate(uses.admin, 'change-role', { id: people.users.admin.id, from: 'admin', role: 'agent' }), 409, /only administrator/);
  assert.equal((await query('SELECT role FROM users WHERE id=$1', [people.users.admin.id]))[0].role, 'admin');
});

test('two administrators who step down at the same moment leave one behind', async () => {
  const { id, email } = people.users.manager, first = people.users.admin.id;
  await mutate(uses.admin, 'change-role', { id, from: 'manager', role: 'admin' });
  const loose = await create();
  await mutate(uses.admin, 'assign', { ticket_id: loose, group_id: '', assignee_id: id, priority: 'normal' });
  const results = await Promise.allSettled([mutate(uses.admin, 'change-role', { id, from: 'admin', role: 'manager' }), mutate(uses.manager, 'change-role', { id: first, from: 'admin', role: 'manager' })]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1, JSON.stringify(results));
  const left = await query("SELECT id FROM users WHERE tenant_id=$1 AND role='admin' AND active", [tenant]);
  assert.equal(left.length, 1);
  // Each one on their own, at once.
  const survivor = left[0].id === first ? 'admin' : 'manager', other = survivor === 'admin' ? id : first;
  await mutate(uses[survivor], 'change-role', { id: other, from: 'manager', role: 'admin' });
  const own = await Promise.allSettled([mutate(uses.admin, 'change-role', { id: first, from: 'admin', role: 'agent' }), mutate(uses.manager, 'change-role', { id, from: 'admin', role: 'agent' })]);
  assert.equal(own.filter(result => result.status === 'fulfilled').length, 1, JSON.stringify(own));
  const [{ id: last }] = await query("SELECT id FROM users WHERE tenant_id=$1 AND role='admin' AND active", [tenant]);
  const holder = last === first ? 'admin' : 'manager';
  if (holder === 'manager') { await mutate(uses.manager, 'change-role', { id: first, from: 'agent', role: 'admin' }); await mutate(uses.admin, 'change-role', { id, from: 'admin', role: 'manager' }); }
  else await mutate(uses.admin, 'change-role', { id, from: 'agent', role: 'manager' });
  // Whoever lost the sight of tickets without a group no longer holds one, and it is in the records.
  assert.equal((await query('SELECT assignee_id FROM tickets WHERE id=$1', [loose]))[0].assignee_id, null);
  assert.equal((await query("SELECT count(*)::int n FROM ticket_events WHERE ticket_id=$1 AND kind='role-change'", [loose]))[0].n, 1);
  const log = await query("SELECT detail FROM operation_events WHERE tenant_id=$1 AND kind='role-change' AND resource_id=$2", [tenant, id]);
  assert.ok(log.length >= 2 && log.every(entry => entry.detail.before && entry.detail.after)); assert.ok(email);
});

test('everybody changes their own name and password, and nobody else’s', async () => {
  await mutate(uses.customer, 'own-name', { name: 'Avery New', id: people.users.agent.id });
  const names = await query('SELECT id,name FROM users WHERE id=ANY($1)', [[people.users.customer.id, people.users.agent.id]]);
  assert.equal(names.find(row => row.id === people.users.customer.id).name, 'Avery New'); assert.notEqual(names.find(row => row.id === people.users.agent.id).name, 'Avery New');
  await rejected(mutate(uses.customer, 'own-name', { name: '  ' }), 400);
  const second = await signIn({ ...people.users.customer, password: people.password }), next = 'a-new-password-of-mine';
  await rejected(changePassword(uses.customer, { current: 'not-my-password-1', password: next }), 403);
  await rejected(changePassword(uses.customer, { current: people.password, password: 'short' }), 400);
  await rejected(changePassword(undefined, { current: people.password, password: next }), 401);
  await changePassword(uses.customer, { current: people.password, password: next });
  await transaction(client => authorized(client, uses.customer));
  await rejected(transaction(client => authorized(client, second)), 401);
  await rejected(signIn({ ...people.users.customer, password: people.password }), 401);
  await signIn({ ...people.users.customer, password: next });
  await changePassword(uses.customer, { current: next, password: people.password });
});

test('the company’s name and logo are for administrators to change and reach emails and the help centre', async () => {
  const blue = await picture('#2563eb'), red = await picture('#dc2626');
  for (const key of ['agent', 'manager', 'customer']) { await rejected(mutate(uses[key], 'company-name', { name: 'Taken' }), 403); await rejected(mutate(uses[key], 'company-logo', { image: blue }), 403); await rejected(mutate(uses[key], 'company-logo-remove', {}), 403); }
  for (const image of ['', 'not base64!', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64'), (await sharp({ create: { width: 600, height: 20, channels: 3, background: 'red' } }).png().toBuffer()).toString('base64')]) await rejected(mutate(uses.admin, 'company-logo', { image }), 415);
  await mutate(uses.admin, 'company-name', { name: 'Cedar & <Sons>' });
  await mutate(uses.admin, 'company-logo', { image: blue });
  const { business } = await helpData(undefined, people.users.admin.workspace);
  assert.equal(business.name, 'Cedar & <Sons>');
  const get = version => logoRoute(new Request('https://resolve.example.invalid'), { params: Promise.resolve({ version }) });
  const shown = await get(business.logo);
  assert.equal(shown.headers.get('content-type'), 'image/png'); assert.equal(Buffer.from(await shown.arrayBuffer()).toString('base64'), blue);
  await issueInvitation(uses.admin, { user_id: (await person('wrong@example.invalid')).id, by: 'email' });
  assert.ok(sent[0].subject.startsWith('Cedar & <Sons>: ')); assert.ok(sent[0].html.includes(`/api/logo/${business.logo}`)); assert.ok(sent[0].html.includes('Cedar &amp; &lt;Sons&gt;')); assert.ok(!sent[0].html.includes('<Sons>'));
  await mutate(uses.admin, 'company-logo', { image: red });
  assert.equal((await get(business.logo)).status, 404, 'The address of the old picture ends');
  await mutate(uses.admin, 'company-logo-remove', {});
  assert.equal((await helpData(undefined, people.users.admin.workspace)).business.logo, null);
  for (const version of ['x', "' OR 1=1", 'a'.repeat(32)]) assert.equal((await get(version)).status, 404);
  assert.deepEqual((await query("SELECT detail->>'after' AS after FROM operation_events WHERE tenant_id=$1 AND kind='company-name'", [tenant])).map(row => row.after), ['Cedar & <Sons>']);
});

test('an agent passes a ticket on after a warning, and then no longer sees it', async () => {
  const id = await create({ group_id: people.groups.cedar }), child = await create({ group_id: people.groups.cedar });
  const version = async ticket => (await query('SELECT version FROM tickets WHERE id=$1', [ticket]))[0].version;
  await mutate(uses.manager, 'merge', { ticket_id: child, primary_id: id, version: await version(child), primary_version: await version(id) }).catch(() => {});
  const other = (await mutate(uses.admin, 'group', { name: 'Billing team' }), (await query("SELECT id FROM groups WHERE tenant_id=$1 AND name='Billing team'", [tenant]))[0].id);
  await mutate(uses.admin, 'membership', { group_id: other, user_id: people.users.manager.id });
  await mutate(uses.agent, 'assign', { ticket_id: id, group_id: people.groups.cedar, assignee_id: people.users.agent.id, priority: 'normal' });
  await run(); sent.length = 0;
  const data = await ticketData(uses.agent, id);
  assert.ok(data.allGroups.some(group => group.id === other)); assert.ok(!data.teams.some(item => item.group_id === other)); assert.equal(data.keepsAccess, false);
  const move = extra => mutate(uses.agent, 'assign', { ticket_id: id, group_id: other, assignee_id: '', priority: 'high', ...extra });
  await rejected(move({}), 409, /no longer open/);
  await rejected(move({ leaving: 'yes', assignee_id: people.users.manager.id }), 403);
  await rejected(move({ leaving: 'yes', group_id: '' }), 403);
  await rejected(move({ leaving: 'yes', group_id: people.groups.harbor }), 400);
  await rejected(mutate(uses.customer, 'assign', { ticket_id: id, group_id: other, assignee_id: '', priority: 'high', leaving: 'yes' }), 403);
  assert.equal((await query('SELECT group_id FROM tickets WHERE id=$1', [id]))[0].group_id, people.groups.cedar);
  assert.equal(await move({ leaving: 'yes' }), '/');
  const [moved] = await query('SELECT group_id,assignee_id,priority FROM tickets WHERE id=$1', [id]);
  assert.deepEqual(moved, { group_id: other, assignee_id: null, priority: 'high' });
  await rejected(ticketData(uses.agent, id), 404);
  await rejected(move({ leaving: 'yes', group_id: people.groups.cedar }), 404);
  const { events, ticket } = await ticketData(uses.manager, id);
  assert.equal(ticket.group_name, 'Billing team');
  const last = events.find(event => event.after_data.group === 'Billing team');
  assert.ok(last && last.before_data.group && !('group_id' in last.after_data), 'The history shows names');
  await run();
  assert.deepEqual(sent.map(mail => mail.to), [people.users.manager.email]);
  // Whoever is in both groups gives it to somebody there directly.
  const back = await mutate(uses.manager, 'assign', { ticket_id: id, group_id: people.groups.cedar, assignee_id: people.users.agent.id, priority: 'high' });
  assert.equal(back, `/tickets/${id}`);
  await ticketData(uses.agent, id);
  assert.equal((await query('SELECT count(*)::int n FROM tickets WHERE merged_into=$1 AND group_id<>$2', [id, people.groups.cedar]))[0].n, 0);
});

test('an answer for somebody without a sign-in has no links, and many tickets of one sender are one summary', async () => {
  const from = 'busy@stranger.example.invalid';
  const mail = number => ({ receipt_id: randomBytes(12).toString('hex'), to: [inbox], from, subject: `Request ${number}`, text: 'Something is broken.', sender_authenticated: true, text_truncated: false, headers: {} });
  waiting.push(...[1, 2, 3, 4, 5, 6].map(mail));
  await run();
  const news = sent.filter(item => item.to === people.users.admin.email).map(item => item.subject);
  assert.equal(news.filter(subject => subject.startsWith('Many new tickets')).length, 1, news.join()); assert.equal(news.length, 4);
  const confirmation = sent.find(item => item.to === from);
  assert.match(confirmation.subject, /: We got your request \(#\d+\)$/);
  waiting.push({ ...mail(7), subject: confirmation.subject }); await run();
  assert.equal((await query('SELECT count(*)::int n FROM tickets t JOIN users u ON u.id=t.requester_id WHERE u.email=$1', [from]))[0].n, 6, 'Our own confirmation never opens a ticket');
  sent.length = 0;
  const [{ id }] = await query('SELECT t.id FROM tickets t JOIN users u ON u.id=t.requester_id WHERE u.email=$1 ORDER BY number LIMIT 1', [from]);
  await mutate(uses.admin, 'reply', { ticket_id: id, body: 'Here is the answer.' }); await run();
  const [answer] = sent.filter(item => item.to === from);
  assert.ok(answer.text.startsWith('Here is the answer.')); assert.ok(!/\/tickets\/|\/api\/files\//.test(answer.text + answer.html)); assert.match(answer.text, /reply to this email/);
  const data = await ticketData(uses.admin, id);
  assert.equal(data.deliveries[0].message_id, data.messages.at(-1).id); assert.equal(data.deliveries[0].managed_status, 'accepted');
});
