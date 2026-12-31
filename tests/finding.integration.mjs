import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import sharp from 'sharp';
import { signIn } from '../lib/auth.ts';
import { closeDatabase, database } from '../lib/db.ts';
import { downloadFile, dropFile, fileLimit, holdFile, mayUpload, uploadFile } from '../lib/files.ts';
import { ticketData, workspaceData } from '../lib/resolve.ts';
import { teamReplyData } from '../lib/team-replies.ts';
import { fixtures, requireIsolatedDatabase } from '../scripts/fixtures.mjs';
import { migrate } from '../scripts/migrate.mjs';
import { mutate } from './ticket-actions.mjs';

const uses = {};
let people, tenant;
const query = async (text, values = []) => (await database().query(text, values)).rows;
const rejected = (promise, status, words) => assert.rejects(promise, error => { assert.equal(error.status, status, error.message); if (words) assert.match(error.message, words); return true; });
const create = async (extra = {}, key = 'admin') => (await mutate(uses[key], 'create-ticket', { ...(key === 'customer' ? {} : { requester_id: people.users.customer.id, group_id: people.groups.cedar }), subject: 'A question', body: 'Text', ...extra })).split('/').pop();
const find = async (search, key = 'admin', extra = {}) => { const { tickets, ...rest } = await workspaceData(uses[key], { search, queue: 'all', ...extra }); return { ids: tickets.map(ticket => ticket.id), ...rest }; };
const words = content => ({ filename: 'notes.txt', type: 'text/plain', content: Buffer.from(content) });
const hold = async (key, file = words('Synthetic notes ' + randomUUID())) => holdFile(uses[key], randomUUID(), file);

before(async () => {
  requireIsolatedDatabase();
  await database().query('CREATE SCHEMA finding_synthetic');
  await closeDatabase();
  const url = new URL(process.env.DATABASE_URL);
  url.searchParams.set('options', '-csearch_path=finding_synthetic');
  process.env.DATABASE_URL = url.href;
  await migrate();
  people = await fixtures(); tenant = people.businesses.cedar;
  for (const key of ['admin', 'manager', 'agent', 'customer', 'outsideAgent', 'otherAdmin']) uses[key] = await signIn({ ...people.users[key], password: people.password });
});
beforeEach(() => database().query('DELETE FROM rate_limits'));
after(closeDatabase);

test('search finds words inside messages, by their beginning, across subject, person and number', async () => {
  const id = await create({ subject: 'Heating is off', body: 'The Überdruck valve leaks. Order INV-2044, see report_final.' });
  for (const search of ['valve', 'VALV', 'überdr', '2044', 'inv-2044', 'final', 'valve heating', 'leaks  valve']) assert.deepEqual((await find(search)).ids, [id], search);
  for (const search of ['alve', 'valve radiator', '!!!']) assert.deepEqual((await find(search)).ids, [], search);
  const name = people.users.customer.email.split('@')[0], [{ number }] = await query('SELECT number FROM tickets WHERE id=$1', [id]);
  assert.ok((await find(`${name} valve`)).ids.includes(id));
  assert.ok((await find(`#${number} valve`)).ids.includes(id));
  // Nothing typed can become a command.
  for (const search of ["'", "va' | 'x", 'valve:*&!(', '\\', '%', '--']) await find(search);
  const { excerpts } = await find('valve');
  assert.equal(excerpts[id].hit, 'valve'); assert.match(excerpts[id].before, /Überdruck $/); assert.match(excerpts[id].after, /^ leaks\./);
});

test('search never shows private notes to customers, other groups or other businesses', async () => {
  const id = await create({ subject: 'Plain question', body: 'Nothing special' }, 'customer');
  await mutate(uses.admin, 'assign', { ticket_id: id, group_id: people.groups.cedar, assignee_id: '', priority: 'normal' });
  await mutate(uses.admin, 'note', { ticket_id: id, body: 'Suspected zanzibar fraud' });
  assert.deepEqual((await find('zanzibar')).ids, [id]);
  for (const key of ['customer', 'outsideAgent', 'otherAdmin']) { const found = await find('zanzibar', key); assert.deepEqual([found.ids, found.total, found.everywhere, found.excerpts], [[], 0, 0, {}], key); }
  // The word is in the note and in the subject: the customer finds the ticket, and no line of the note.
  const both = await create({ subject: 'Quokka order', body: 'Hello' }, 'customer');
  await mutate(uses.admin, 'note', { ticket_id: both, body: 'The quokka is sold out, do not tell' });
  const found = await find('quokka', 'customer');
  assert.deepEqual(found.ids, [both]); assert.deepEqual(found.excerpts, {});
  // Customers cannot use the search to test other people's addresses.
  assert.deepEqual((await find(people.users.customer.email, 'customer')).ids, []);
});

test('search answers for merged conversations and says what the other lists hold', async () => {
  const first = await create({ subject: 'Main', body: 'Main text' }), second = await create({ subject: 'Twin', body: 'The word pelican stands here' });
  const versions = Object.fromEntries((await query('SELECT id,version FROM tickets WHERE id=ANY($1)', [[first, second]])).map(row => [row.id, row.version]));
  await mutate(uses.admin, 'merge', { actor_id: people.users.admin.id, ticket_id: second, version: versions[second], primary_id: first, primary_version: versions[first] });
  const open = await find('pelican', 'admin', { queue: 'open' });
  assert.deepEqual(open.ids, [first]); assert.equal(open.excerpts[first].hit, 'pelican');
  await mutate(uses.admin, 'status', { ticket_id: first, status: 'resolved' });
  const now = await find('pelican', 'admin', { queue: 'open' });
  assert.deepEqual([now.ids, now.total, now.everywhere], [[], 0, 1]);
});

test('the word index is used', async () => {
  const client = await database().connect();
  try {
    await client.query('SET enable_seqscan=off');
    const { messageWords } = await import('../lib/search.ts');
    const plan = (await client.query(`EXPLAIN SELECT 1 FROM messages m WHERE ${messageWords} @@ to_tsquery('simple',$1)`, ["'valve':*"])).rows.map(row => row['QUERY PLAN']).join('\n');
    assert.match(plan, /message_words/);
  } finally { await client.query('RESET enable_seqscan'); client.release(); }
});

test('administrators and managers keep team replies; staff read them; customers and other businesses see nothing', async () => {
  await mutate(uses.manager, 'save-team-reply', { title: 'Shipping times', body: 'We ship within two days.' });
  const { replies: [reply] } = await teamReplyData(uses.agent);
  assert.equal(reply.title, 'Shipping times'); assert.equal(reply.editor_id, people.users.manager.id);
  const change = { id: reply.id, reply_version: 1, title: 'Shipping times', body: 'We ship within one day.' };
  await rejected(mutate(uses.agent, 'save-team-reply', { title: 'Mine', body: 'x' }), 403);
  for (const [key, status] of [['agent', 403], ['customer', 403], ['otherAdmin', 404]]) for (const operation of ['save-team-reply', 'delete-team-reply']) await rejected(mutate(uses[key], operation, change), status);
  await rejected(teamReplyData(uses.customer), 403);
  assert.deepEqual((await teamReplyData(uses.otherAdmin)).replies, []);
  await rejected(mutate(uses.admin, 'save-team-reply', { title: 'shipping TIMES', body: 'x' }), 409, /already/);
  await mutate(uses.admin, 'save-team-reply', change);
  await rejected(mutate(uses.manager, 'save-team-reply', change), 409, /Somebody else/);
  await rejected(mutate(uses.manager, 'delete-team-reply', { id: reply.id, reply_version: 1 }), 409);
  const ticket = await create({}, 'customer'); await query('UPDATE tickets SET group_id=$2 WHERE id=$1', [ticket, people.groups.cedar]);
  assert.deepEqual((await ticketData(uses.agent, ticket)).shared.map(item => item.body), ['We ship within one day.']);
  assert.deepEqual((await ticketData(uses.customer, ticket)).shared, []);
  await mutate(uses.manager, 'delete-team-reply', { id: reply.id, reply_version: 2 });
  assert.deepEqual((await teamReplyData(uses.admin)).replies, []);
});

test('files wait for their author alone and leave together with the message, once', async () => {
  const ticket = await create({}, 'customer');
  const mine = [await hold('customer'), await hold('customer')], theirs = await hold('admin');
  await rejected(downloadFile(uses.customer, mine[0]), 404);
  await rejected(mutate(uses.customer, 'reply', { ticket_id: ticket, body: 'See this', files: JSON.stringify([mine[0], theirs]) }), 409, /no longer/);
  assert.equal((await query('SELECT 1 FROM messages WHERE ticket_id=$1', [ticket])).length, 1, 'Nothing was sent');
  const reply = { ticket_id: ticket, body: 'See this', submission_id: randomUUID(), files: JSON.stringify(mine) };
  await mutate(uses.customer, 'reply', reply); await mutate(uses.customer, 'reply', reply);
  await rejected(mutate(uses.customer, 'reply', { ...reply, files: undefined }), 409);
  const seen = await ticketData(uses.admin, ticket);
  assert.equal(seen.messages.length, 2); assert.deepEqual(seen.files.map(file => file.id), mine); assert.equal(seen.files[0].message_id, seen.messages[1].id);
  assert.equal((await query('SELECT 1 FROM pending_files WHERE author_id=$1', [people.users.customer.id])).length, 0);
  await rejected(mutate(uses.customer, 'reply', { ticket_id: ticket, body: 'Again', files: JSON.stringify([mine[0]]) }), 409);
  // On a private note they stay with staff.
  await mutate(uses.admin, 'note', { ticket_id: ticket, body: 'Look', files: JSON.stringify([theirs]) });
  await rejected(downloadFile(uses.customer, theirs), 404); assert.equal((await downloadFile(uses.admin, theirs)).filename, 'notes.txt');
  assert.equal((await ticketData(uses.customer, ticket)).files.length, 2);
  // A new ticket takes its files along, or is not created.
  const with_ = await hold('customer');
  await rejected(create({ subject: 'Not made', files: JSON.stringify([randomUUID()]) }, 'customer'), 409);
  assert.equal((await query("SELECT 1 FROM tickets WHERE subject='Not made'")).length, 0);
  assert.deepEqual((await ticketData(uses.customer, await create({ files: JSON.stringify([with_]) }, 'customer'))).files.map(file => file.id), [with_]);
  // Taking a file back works for its author only.
  const kept = await hold('customer'); await dropFile(uses.admin, kept);
  assert.equal((await query('SELECT 1 FROM pending_files WHERE id=$1', [kept])).length, 1);
  await dropFile(uses.customer, kept); assert.equal((await query('SELECT 1 FROM pending_files WHERE id=$1', [kept])).length, 0);
  for (const files of ['no', '{}', '["x"]', JSON.stringify(Array.from({ length: 6 }, randomUUID)), JSON.stringify([kept, kept])]) await assert.rejects(mutate(uses.customer, 'reply', { ticket_id: ticket, body: 'x', files }), error => error.status === 400);
});

test('ten megabytes fit, more does not, and waiting files end after a day', async () => {
  const large = { filename: 'large.png', type: 'image/png', content: await sharp(randomBytes(1850 * 1850 * 3), { raw: { width: 1850, height: 1850, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer() };
  assert.ok(large.content.length > 10_000_000 && large.content.length <= fileLimit, `${large.content.length}`);
  const id = await hold('customer', large), ticket = await create({ files: JSON.stringify([id]) }, 'customer');
  assert.deepEqual((await downloadFile(uses.customer, id)).content, large.content);
  const small = await downloadFile(uses.customer, id, true), size = await sharp(small.content).metadata();
  assert.deepEqual([small.type, size.width, size.format], ['image/webp', 960, 'webp']); assert.ok(small.content.length <= 1048576);
  // It waits without a group, so all staff can open it. In a group only its members can.
  assert.equal((await downloadFile(uses.outsideAgent, id, true)).type, 'image/webp');
  await rejected(downloadFile(uses.otherAdmin, id, true), 404);
  await mutate(uses.admin, 'assign', { ticket_id: ticket, group_id: people.groups.cedar, assignee_id: '', priority: 'normal' });
  await rejected(downloadFile(uses.outsideAgent, id, true), 404);
  await rejected(hold('customer', { ...large, content: Buffer.alloc(fileLimit + 1, 65), filename: 'l.txt', type: 'text/plain' }), 413, /10 MB/);
  // A small file can hide an enormous picture.
  const bomb = { ...large, content: await sharp({ create: { width: 6000, height: 6000, channels: 3, background: '#fff' } }).png().toBuffer() };
  await rejected(hold('customer', bomb), 415, /25 megapixels/);
  const old = await hold('agent'); await query("UPDATE pending_files SET created_at=now()-interval '25 hours' WHERE id=$1", [old]);
  await hold('agent'); assert.equal((await query('SELECT 1 FROM pending_files WHERE id=$1', [old])).length, 0);
  // Two hundred megabytes a day, however they are spread.
  await query(`INSERT INTO pending_files(id,tenant_id,author_id,filename,content_type,content,checksum) SELECT gen_random_uuid(),$1,$2,'fill.txt','text/plain',convert_to(repeat('a',10485760),'UTF8'),'x' FROM generate_series(1,20)`, [tenant, people.users.agent.id]);
  await rejected(hold('agent'), 429, /200 MB/);
  const message = (await ticketData(uses.customer, ticket)).messages[0].id;
  await rejected(uploadFile(uses.agent, { ticket, message, id: randomUUID(), file: words('x') }), 404);
  for (let round = 0; round < 60; round++) await mayUpload(uses.customer);
  await rejected(mayUpload(uses.customer), 429); await rejected(mayUpload(undefined), 401);
});
