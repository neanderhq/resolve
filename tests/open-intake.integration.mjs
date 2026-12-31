import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { signIn } from '../lib/auth.ts';
import { closeDatabase, database, transaction } from '../lib/db.ts';
import { runAutomation } from '../lib/automation.ts';
import { mailReviewData } from '../lib/mail-review.ts';
import { runManagedMail } from '../lib/managed-mail-automation.ts';
import { authorized, ticketData, workspaceData, directory } from '../lib/resolve.ts';
import { markSchedule, scheduleState, scheduleStatus } from '../lib/schedule-status.ts';
import { fixtures, requireIsolatedDatabase } from '../scripts/fixtures.mjs';
import { migrate } from '../scripts/migrate.mjs';
import { mutate } from './ticket-actions.mjs';

const inbox = 'app-bbbbbbbbbbbbbbbbbbbbbbbb-published@inbox.example.invalid', app = 'help@sender.example.invalid';
const sent = [], waiting = [], uses = {};
let server, people, tenant;
const query = async (text, values = []) => (await database().query(text, values)).rows;
const rejected = (promise, status) => assert.rejects(promise, error => error.status === status);
const run = () => runManagedMail(tenant);
const to = address => sent.filter(mail => mail.to === address);
/** Puts emails in the inbox, runs one check and answers what became of each. */
async function arrive(...mails) {
  const ready = mails.map(mail => ({ receipt_id: randomBytes(12).toString('hex'), to: [inbox], subject: 'Help please', text: 'Something is broken.', sender_authenticated: true, text_truncated: false, headers: {}, ...mail }));
  waiting.push(...ready);
  await run();
  const rows = await query('SELECT provider_id,outcome FROM mail_received WHERE provider_id=ANY($1)', [ready.map(mail => 'ses:' + mail.receipt_id)]);
  return ready.map(mail => rows.find(row => row.provider_id === 'ses:' + mail.receipt_id)?.outcome);
}
const everyStaff = () => ['admin', 'agent', 'manager', 'outsideAgent', 'outsideManager'].map(key => people.users[key].email).sort();
const ticketsOf = address => query('SELECT t.* FROM tickets t JOIN users u ON u.id=t.requester_id WHERE t.tenant_id=$1 AND u.email=$2 ORDER BY t.number', [tenant, address]);

before(async () => {
  requireIsolatedDatabase();
  await database().query('CREATE SCHEMA open_intake_synthetic');
  await closeDatabase();
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.set('options', '-csearch_path=open_intake_synthetic');
  process.env.DATABASE_URL = url.href;
  await migrate();
  people = await fixtures(); tenant = people.businesses.cedar;
  for (const key of ['admin', 'manager', 'agent', 'customer', 'outsideAgent']) uses[key] = await signIn({ ...people.users[key], password: people.password });
  Object.assign(process.env, { AWS_ACCESS_KEY_ID: 'fixture', AWS_SECRET_ACCESS_KEY: 'synthetic-loopback-key', AWS_REGION: 'us-east-1', RESOLVE_AUTOMATION_KEY: randomBytes(32).toString('hex'),
    NEANDER_EMAIL_INBOUND_ADDRESS: inbox, NEANDER_EMAIL_FROM: `Help desk <${app}>`, RESOLVE_INBOUND_WORKSPACE: people.users.customer.workspace });
  server = createServer(async (request, response) => {
    let body = '';
    for await (const part of request) body += part;
    const reply = value => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    if (request.url.includes('/v1/inbox')) return reply({ messages: waiting.splice(0, 20), cursor: null });
    if (request.method === 'POST') sent.push(JSON.parse(body));
    reply({ status: 'accepted', provider_message_id: 'synthetic' });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  process.env.NEANDER_EMAIL_API_URL = 'http://127.0.0.1:' + server.address().port;
});
beforeEach(async () => { await run(); sent.length = 0; });
after(async () => { server?.closeAllConnections(); server?.close(); await closeDatabase(); });

test('a stranger opens a ticket, hears back, the right people are told, and one answer goes out', async () => {
  const address = 'jane.doe@stranger.example.invalid';
  assert.deepEqual(await arrive({ from: address, subject: 'Secret plan 42', text: 'My private words' }), ['imported']);
  const [ticket, ...more] = await ticketsOf(address);
  assert.equal(more.length, 0); assert.equal(ticket.channel, 'email'); assert.equal(ticket.group_id, null);
  const [confirmation, ...others] = to(address), [{ name: business }] = await query('SELECT name FROM businesses WHERE id=$1', [tenant]);
  assert.equal(others.length, 0);
  assert.equal(confirmation.subject, `${business}: We got your request (#${ticket.number})`);
  assert.match(confirmation.reply_to, /\+[a-f0-9]{24}@/);
  // It could reach the wrong person one day, so nothing of the request is in it.
  assert.ok(!/Secret plan|private words|Jane|tickets\//.test(JSON.stringify(confirmation)));
  // No group yet: all staff hear of it once, and can open it.
  assert.deepEqual(sent.filter(mail => mail.to !== address).map(mail => mail.to).sort(), everyStaff());
  assert.match(to(people.users.admin.email)[0].text, new RegExp('/tickets/' + ticket.id));
  assert.ok(!JSON.stringify(to(people.users.admin.email)).includes('My private words'));
  for (const key of ['agent', 'outsideAgent']) assert.equal((await ticketData(uses[key], ticket.id)).ticket.id, ticket.id);
  sent.length = 0;
  // Given to a group: its members hear of it. The administrator who did it does not.
  await mutate(uses.admin, 'assign', { ticket_id: ticket.id, group_id: people.groups.cedar, assignee_id: '', priority: 'normal' });
  await run();
  assert.ok(to(people.users.agent.email).length === 1 && to(people.users.manager.email).length === 1);
  assert.equal(to(people.users.admin.email).length, 0); assert.equal(to(people.users.outsideAgent.email).length, 0);
  sent.length = 0;
  await mutate(uses.admin, 'assign', { ticket_id: ticket.id, group_id: people.groups.cedar, assignee_id: people.users.agent.id, priority: 'normal' });
  await run();
  assert.deepEqual(sent.map(mail => [mail.to, mail.subject]), [[people.users.agent.email, `Assigned to you: #${ticket.number}: Secret plan 42`]]);
  sent.length = 0;
  await mutate(uses.agent, 'reply', { ticket_id: ticket.id, body: 'Here is your answer.' });
  await run(); await run();
  assert.deepEqual(sent.map(mail => mail.to), [address]);
  // The confirmation and the answer lead back to the same ticket.
  assert.equal(sent[0].reply_to, confirmation.reply_to);
  sent.length = 0;
  assert.deepEqual(await arrive({ from: address, to: [confirmation.reply_to], subject: 'Re: thanks', text: 'That helped.' }), ['imported']);
  assert.equal((await ticketData(uses.agent, ticket.id)).messages.at(-1).body, 'That helped.');
  assert.equal((await ticketsOf(address)).length, 1);
  assert.deepEqual(sent.map(mail => mail.to), [people.users.agent.email]);
  assert.match(sent[0].subject, /^Customer answered: /);
});

test('nobody joins or learns about a ticket that is not theirs', async () => {
  const owner = 'owner@stranger.example.invalid';
  await arrive({ from: owner });
  const [ticket] = await ticketsOf(owner), alias = to(owner)[0].reply_to;
  sent.length = 0;
  // Another person writes to the reply address, an unconfirmed email pretends to be the owner, and one uses two addresses.
  assert.deepEqual(await arrive({ from: 'other@stranger.example.invalid', to: [alias], text: 'From another person' }, { from: owner, to: [alias], sender_authenticated: false, text: 'Pretending' }), ['imported', 'imported']);
  assert.equal((await ticketData(uses.admin, ticket.id)).messages.length, 1);
  const [other] = await ticketsOf('other@stranger.example.invalid');
  assert.equal(other.followup_of, null);
  assert.equal((await ticketData(uses.admin, other.id)).mailNotes[0].separate, true);
  assert.ok(!to('other@stranger.example.invalid')[0].text.includes('#' + ticket.number));
  // The unconfirmed one gets no email at all, and staff see the warning.
  assert.equal(to(owner).length, 0);
  assert.equal((await ticketData(uses.admin, (await ticketsOf(owner))[1].id)).mailNotes[0].verified, false);
  // With a colleague and the shared address in copy it is still an answer.
  assert.deepEqual(await arrive({ from: owner, to: [alias, inbox, 'someone@elsewhere.example.invalid'], text: 'Answer to all' }), ['imported']);
  assert.equal((await ticketData(uses.admin, ticket.id)).messages.length, 2);
  // Forwarded from the company's own address.
  assert.deepEqual(await arrive({ from: 'via@stranger.example.invalid', to: ['support@company.example.invalid'] }), ['imported']);
});

test('an unconfirmed email for somebody with a sign-in, and one from a colleague, wait for a person', async () => {
  const before = (await ticketsOf(people.users.customer.email)).length;
  assert.deepEqual(await arrive({ from: people.users.customer.email, sender_authenticated: false }, { from: people.users.agent.email, subject: 'Fwd: a customer wrote', text: 'Please help this customer' }), ['triage', 'triage']);
  assert.equal((await ticketsOf(people.users.customer.email)).length, before);
  assert.deepEqual(sent.map(mail => [mail.to, mail.subject]), [[people.users.admin.email, 'An email waits for your check']]);
  const review = () => transaction(async client => mailReviewData(client, await authorized(client, uses.admin)));
  const item = (await review()).items.find(entry => entry.sender === people.users.agent.email);
  for (const key of ['customer', 'agent', 'manager']) await rejected(mutate(uses[key], 'review-mail', { id: item.id, state: 'ticket' }), 403);
  await rejected(mutate(uses.admin, 'review-mail', { id: item.id, state: 'ticket' }), 400);
  await rejected(mutate(uses.admin, 'review-mail', { id: item.id, state: 'spam' }), 409);
  const address = await mutate(uses.admin, 'review-mail', { id: item.id, state: 'ticket', requester_id: people.users.customer.id });
  const { ticket, messages } = await ticketData(uses.customer, address.split('/').pop());
  assert.equal(ticket.subject, 'Fwd: a customer wrote'); assert.equal(messages[0].body, 'Please help this customer');
  await rejected(mutate(uses.admin, 'review-mail', { id: item.id, state: 'ticket', requester_id: people.users.customer.id }), 409);
});

test('machines, bounces and our own email never start a loop', async () => {
  const from = 'machine-test@stranger.example.invalid';
  assert.deepEqual(await arrive(
    { from, headers: { 'Auto-Submitted': 'auto-replied' } }, { from, headers: { Precedence: 'bulk' } }, { from: 'mailer-daemon@stranger.example.invalid' }, { from: 'postmaster@stranger.example.invalid' },
    { from: app }, { from: inbox }, { from: inbox.replace('@', '+' + 'a'.repeat(24) + '@') }, { from, subject: 'We got your request (#77)' },
  ), Array(8).fill('suppressed-automatic'));
  assert.equal(sent.length, 0);
  // Without those signs it is kept as a ticket, but a machine gets no confirmation.
  assert.deepEqual(await arrive({ from: 'no-reply@shop.example.invalid', subject: 'Order 5' }, { from: 'away@stranger.example.invalid', subject: 'Automatic reply: Holiday' }), ['imported', 'imported']);
  assert.deepEqual([...new Set(sent.map(mail => mail.to))].sort(), everyStaff());
});

test('one sender gets three confirmations a day, and floods wait for a person', async () => {
  const from = 'many@stranger.example.invalid', mails = Array.from({ length: 20 }, (_, index) => ({ from, subject: 'Mail ' + index }));
  await arrive(...mails); await run(); await run();
  assert.equal(to(from).length, 3);
  assert.equal((await ticketsOf(from)).length, 20);
  // After the first few, one summary each for all staff.
  const [{ id: writer }] = await query('SELECT id FROM users WHERE tenant_id=$1 AND email=$2', [tenant, from]);
  assert.deepEqual((await query('SELECT u.email FROM mail_notices n JOIN users u ON u.id=n.recipient_id WHERE n.about_id=$1', [writer])).map(row => row.email).sort(), everyStaff());
  assert.ok(to(people.users.outsideAgent.email).some(mail => /queue=unassigned/.test(mail.text)));
  assert.deepEqual(await arrive({ from, subject: 'Mail 21' }), ['triage']);
  assert.equal(to(from).length, 3);
});

test('the same email twice makes one ticket', async () => {
  const from = 'twice@stranger.example.invalid', headers = { 'Message-ID': '<one@stranger.example.invalid>' };
  assert.deepEqual(await arrive({ from, headers }, { from, headers }), ['imported', 'duplicate-message']);
  assert.deepEqual(await arrive({ from, subject: 'No number' }), ['imported']);
  assert.deepEqual(await arrive({ from, subject: 'No number' }), ['duplicate-message']);
  // Another email with the same words but its own number is a new one.
  assert.deepEqual(await arrive({ from, headers: { 'Message-ID': '<two@stranger.example.invalid>' } }), ['imported']);
  assert.equal((await ticketsOf(from)).length, 3);
  assert.equal(to(from).length, 3);
});

test('spam leaves the lists, stops the sender, and can come back', async () => {
  const from = 'spam@stranger.example.invalid';
  await arrive({ from, subject: 'Buy now' });
  const [{ id }] = await ticketsOf(from), listed = async session => (await workspaceData(session, 'all')).tickets.some(ticket => ticket.id === id);
  await rejected(mutate(uses.customer, 'mark-spam', { ticket_id: id, version: 1 }), 403);
  await mutate(uses.admin, 'assign', { ticket_id: id, group_id: people.groups.cedar, assignee_id: '', priority: 'normal' });
  assert.ok(await listed(uses.agent));
  await rejected(mutate(uses.outsideAgent, 'mark-spam', { ticket_id: id, version: 1 }), 404);
  const { ticket } = await ticketData(uses.agent, id);
  await rejected(mutate(uses.agent, 'mark-spam', { ticket_id: id, version: ticket.version - 1 }), 409);
  assert.equal(await mutate(uses.agent, 'mark-spam', { ticket_id: id, version: ticket.version }), '/');
  assert.ok(!await listed(uses.agent) && !await listed(uses.admin));
  assert.ok(!(await directory(uses.admin)).contacts.some(person => person.email === from));
  sent.length = 0;
  assert.deepEqual(await arrive({ from, subject: 'Buy again' }), ['spam']);
  assert.equal(sent.length, 0); assert.equal((await ticketsOf(from)).length, 1);
  await rejected(mutate(uses.manager, 'not-spam', { kind: 'ticket', id }), 404);
  await rejected(mutate(uses.customer, 'not-spam', { kind: 'ticket', id }), 403);
  const kept = (await query("SELECT id FROM mail_intake WHERE sender=$1 AND state='spam'", [from]))[0].id;
  await rejected(mutate(uses.agent, 'not-spam', { kind: 'email', id: kept }), 403);
  // The agent who marked it takes it back.
  assert.equal(await mutate(uses.agent, 'not-spam', { kind: 'ticket', id }), `/tickets/${id}`);
  assert.ok(await listed(uses.agent));
  assert.deepEqual(await arrive({ from, subject: 'Not spam' }), ['imported']);
  assert.equal(await mutate(uses.admin, 'not-spam', { kind: 'email', id: kept }), '/intake');
  // Marking an unconfirmed email never silences the real person.
  await arrive({ from: people.users.customer.email, sender_authenticated: false, subject: 'Pretending again' });
  const pretended = (await query("SELECT id FROM mail_intake WHERE subject='Pretending again'"))[0].id;
  await mutate(uses.admin, 'review-mail', { id: pretended, state: 'spam' });
  assert.deepEqual(await arrive({ from: people.users.customer.email, sender_authenticated: false, subject: 'Third' }, { from: people.users.customer.email, subject: 'The real one' }), ['spam', 'imported']);
  const phone = (await mutate(uses.admin, 'create-ticket', { requester_id: people.users.customer.id, subject: 'By phone', body: 'Call' })).split('/').pop();
  await rejected(mutate(uses.admin, 'mark-spam', { ticket_id: phone, version: 1 }), 409);
});

test('staff emails follow access, assignment and each person’s own choice', async () => {
  const create = async (extra = {}) => (await mutate(uses.admin, 'create-ticket', { requester_id: people.users.customer.id, subject: 'Choice', body: 'Text', ...extra })).split('/').pop();
  await rejected(mutate(uses.customer, 'mail-choice', { kind: 'new', on: 'no' }), 403);
  await mutate(uses.agent, 'mail-choice', { kind: 'new', on: 'no' });
  const id = await create({ group_id: people.groups.cedar }); await run();
  assert.equal(to(people.users.agent.email).length, 0); assert.equal(to(people.users.manager.email).length, 1);
  assert.equal(to(people.users.admin.email).length, 0, 'Nobody is told about what they did themselves');
  sent.length = 0;
  await mutate(uses.agent, 'mail-choice', { kind: 'new', on: 'yes' });
  // Nobody holds it: the group hears of the answer. Two messages before the next check are one email.
  for (const body of ['First', 'Second']) await mutate(uses.customer, 'reply', { ticket_id: id, body });
  await run();
  assert.equal(to(people.users.agent.email).length, 1); assert.equal(to(people.users.manager.email).length, 1);
  sent.length = 0;
  // Access that ends before the email goes out stops it.
  await mutate(uses.admin, 'assign', { ticket_id: id, group_id: people.groups.cedar, assignee_id: people.users.agent.id, priority: 'normal' });
  await mutate(uses.admin, 'assign', { ticket_id: id, group_id: people.groups.cedar, assignee_id: '', priority: 'normal' });
  await run();
  assert.equal(sent.length, 0);
  await mutate(uses.agent, 'assign', { ticket_id: id, group_id: people.groups.cedar, assignee_id: people.users.agent.id, priority: 'normal' });
  await run();
  assert.equal(sent.length, 0, 'Taking a ticket yourself sends nothing');
  // Many at once are one email.
  const several = [await create({ group_id: people.groups.cedar }), await create({ group_id: people.groups.cedar })];
  await run(); sent.length = 0;
  const versions = await query('SELECT id,version FROM tickets WHERE id=ANY($1)', [several]);
  await mutate(uses.admin, 'bulk-update', { actor_id: people.users.admin.id, tickets: JSON.stringify(versions), field: 'assignment', assignee_id: people.users.agent.id });
  await run();
  assert.deepEqual(sent.map(mail => [mail.to, mail.subject]), [[people.users.agent.email, '2 tickets were assigned to you']]);
});

test('routing by the scheduled check tells the new assignee', async () => {
  await mutate(uses.admin, 'sla-policy', { name: 'Routing', priority: '*', response_minutes: 60, resolution_minutes: 600, timezone: 'UTC', enabled: 'yes',
    weekly: JSON.stringify(Array(7).fill([[0, 1440]])), holidays: '[]', route_group_id: people.groups.cedar });
  const id = (await mutate(uses.customer, 'create-ticket', { subject: 'Route me', body: 'Text' })).split('/').pop();
  await runAutomation(1000, tenant); sent.length = 0; await run();
  const [{ assignee_id: assignee }] = await query('SELECT assignee_id FROM tickets WHERE id=$1', [id]);
  assert.ok(assignee);
  assert.ok(sent.some(mail => /^(Assigned to you|\d+ tickets were assigned to you)/.test(mail.subject)));
});

test('long, empty and file emails are kept and say what is missing', async () => {
  const from = 'parts@stranger.example.invalid';
  assert.deepEqual(await arrive({ from, subject: 'Long', text: 'x'.repeat(100), text_truncated: true }, { from, subject: 'Empty', text: '  ' }, { from, subject: 'Files', text: 'See the attached photo' }, { from, subject: 'Quoted', text: 'Thanks\n> see attached' }), Array(4).fill('imported'));
  const notes = {};
  for (const ticket of await ticketsOf(from)) { const data = await ticketData(uses.admin, ticket.id); notes[ticket.subject] = { ...data.mailNotes[0], body: data.messages[0].body }; }
  assert.equal(notes.Long.shortened, true); assert.equal(notes.Empty.body, '(This email had no text.)');
  assert.equal(notes.Files.maybe_files, true); assert.equal(notes.Quoted.maybe_files, false);
});

test('scheduled checks say on or off from what really ran', async () => {
  const now = Date.now(), ago = minutes => new Date(now - minutes * 60000), state = (enabled_at, started_at, finished_at) => scheduleState({ enabled_at, started_at, finished_at }, now);
  assert.equal(scheduleState(undefined), 'off');
  assert.equal(state(ago(1), null, null), 'waiting'); assert.equal(state(ago(60), null, null), 'stopped');
  assert.equal(state(null, ago(5), ago(5)), 'on'); assert.equal(state(ago(900), ago(3), ago(60)), 'failing'); assert.equal(state(ago(900), ago(60), ago(60)), 'stopped');
  assert.equal((await scheduleStatus(database(), tenant)).state, 'off');
  await markSchedule(tenant, 'enabled'); assert.equal((await scheduleStatus(database(), tenant)).state, 'waiting');
  await markSchedule(tenant, 'started'); await markSchedule(tenant, 'finished');
  assert.equal((await scheduleStatus(database(), tenant)).state, 'on');
  await markSchedule(randomUUID(), 'started');
});
