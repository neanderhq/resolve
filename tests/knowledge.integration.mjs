import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { migrate } from '../scripts/migrate.mjs';
import { fixtures, requireIsolatedDatabase } from '../scripts/fixtures.mjs';
import { closeDatabase, database } from '../lib/db.ts';
import { signIn } from '../lib/auth.ts';
import { mutate as submit, ticketData } from '../lib/resolve.ts';
import { helpData, knowledgeEditorData } from '../lib/knowledge.ts';
import { mutate } from './ticket-actions.mjs';

let fixture, sessions, category, foreignCategory;
const slug = 'synthetic-cedar';
const rejected = (promise, status) => assert.rejects(promise, error => error.status === status);
const send = (key, operation, input) => submit(sessions[key], operation, { actor_id: fixture.users[key].id, ...input });
async function create(overrides = {}, key = 'admin') {
  const path = await send(key, 'knowledge-save', { category_id: key === 'otherAdmin' ? foreignCategory : category, owner_id: fixture.users[key].id, title: 'Knowledge fixture ' + randomUUID(), body: 'Plain-text help', visibility: 'public', status: 'draft', ...overrides });
  return path.split('/').pop();
}
before(async () => {
  requireIsolatedDatabase();
  await database().query('CREATE SCHEMA knowledge_synthetic'); await closeDatabase();
  const url = new URL(process.env.DATABASE_URL); url.searchParams.set('options', '-csearch_path=knowledge_synthetic'); process.env.DATABASE_URL = url.href;
  await migrate(); await migrate(); fixture = await fixtures(); sessions = {};
  for (const key of ['admin', 'manager', 'agent', 'customer', 'colleague', 'otherAdmin', 'otherCustomer']) sessions[key] = await signIn({ ...fixture.users[key], password: fixture.password });
  for (const key of ['admin', 'otherAdmin']) await send(key, 'knowledge-category', { name: 'Getting started' });
  category = (await knowledgeEditorData(sessions.admin)).categories[0].id;
  foreignCategory = (await knowledgeEditorData(sessions.otherAdmin)).categories[0].id;
});
after(closeDatabase);

test('help service filters anonymous/customer/staff and foreign-business search, details and category metadata', async () => {
  const ids = {};
  for (const visibility of ['public', 'customer', 'staff']) ids[visibility] = await create({ title: `Audience ${visibility}`, visibility, status: 'published' });
  for (const status of ['draft', 'review', 'archived']) ids[status] = await create({ title: `Unpublished ${status}`, status });
  const foreign = await create({ title: 'Foreign-only answer', visibility: 'customer', status: 'published' }, 'otherAdmin');
  for (const [session, allowed] of [[undefined, ['public']], [sessions.customer, ['public', 'customer']], [sessions.agent, ['public', 'customer', 'staff']], [sessions.otherAdmin, ['public']]]) {
    const result = await helpData(session, slug);
    assert.deepEqual(result.articles.map(article => article.id).sort(), allowed.map(key => ids[key]).sort());
    for (const [kind, id] of Object.entries(ids)) {
      if (allowed.includes(kind)) assert.equal((await helpData(session, slug, { id })).article.id, id);
      else { await rejected(helpData(session, slug, { id }), 404); assert.equal((await helpData(session, slug, { query: `Unpublished ${kind}` })).total, 0); }
    }
    await rejected(helpData(session, slug, { id: foreign }), 404);
    const serialized = JSON.stringify(result);
    for (const key of ['owner_id', 'revisions', 'actor_id']) assert.equal(serialized.includes(key), false);
  }
  assert.equal((await helpData(sessions.otherCustomer, 'synthetic-harbor', { query: 'Foreign-only' })).total, 1);
  assert.equal((await helpData(sessions.customer, 'synthetic-harbor', { query: 'Foreign-only' })).total, 0);
  await send('admin', 'knowledge-category', { name: 'Draft-secret category' });
  const secretCategory = (await knowledgeEditorData(sessions.admin)).categories.find(item => item.name === 'Draft-secret category');
  await create({ category_id: secretCategory.id, title: 'Unpublished special category' });
  assert.equal(JSON.stringify(await helpData(sessions.customer, slug)).includes(secretCategory.name), false);
  assert.equal((await helpData(sessions.customer, slug, { category: secretCategory.id })).total, 0);
  assert.equal((await helpData(undefined, slug, { query: '%' })).total, 0);
});
test('knowledge authoring validates business references and role gates; customers cannot read editor/revisions', async () => {
  const id = await create({ owner_id: fixture.users.agent.id }, 'agent');
  await rejected(knowledgeEditorData(sessions.customer, id), 403);
  await rejected(knowledgeEditorData(sessions.otherAdmin, id), 404);
  await rejected(send('customer', 'knowledge-category', { name: 'Forbidden' }), 403);
  await rejected(create({ status: 'published' }, 'agent'), 403);
  await send('agent', 'knowledge-save', { id, version: 1, category_id: category, owner_id: fixture.users.agent.id, title: 'Ready for review', body: 'Agent review copy', visibility: 'customer', status: 'review' });
  await send('manager', 'knowledge-save', { id, version: 2, category_id: category, owner_id: fixture.users.agent.id, title: 'Reviewed answer', body: 'Published review copy', visibility: 'customer', status: 'published' });
  for (const status of ['draft', 'review', 'published', 'archived']) await rejected(send('agent', 'knowledge-save', { id, version: 3, category_id: category, owner_id: fixture.users.agent.id, title: 'Unauthorized edit', body: 'Must not replace publication', visibility: 'public', status }), 403);
  assert.equal((await knowledgeEditorData(sessions.admin, id)).article.version, 3);
  await rejected(create({ owner_id: fixture.users.customer.id }), 400);
  await rejected(create({ owner_id: fixture.users.otherAdmin.id }), 400);
  await rejected(create({ category_id: foreignCategory }), 400);
  await rejected(send('admin', 'knowledge-save', { id, version: 1, actor_id: fixture.users.agent.id }), 409);
  await rejected(submit(undefined, 'knowledge-save', {}), 401);
});
test('immutable revision restore creates a new draft, preserves snapshots, and rejects stale concurrent edits', async () => {
  const id = await create({ title: 'Restore original', body: 'Original private body', visibility: 'staff' });
  const original = (await knowledgeEditorData(sessions.admin, id)).revisions[0];
  const update = { id, version: 1, category_id: category, owner_id: fixture.users.agent.id, title: 'Changed public title', body: '<img src=x onerror=alert(1)>', visibility: 'public', status: 'review' };
  const race = await Promise.allSettled([send('admin', 'knowledge-save', update), send('manager', 'knowledge-save', { ...update, title: 'Other editor' })]);
  assert.equal(race.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(race.find(result => result.status === 'rejected').reason.status, 409);
  await send('manager', 'knowledge-save', { ...update, version: 2, status: 'published' });
  assert.equal((await helpData(undefined, slug, { id })).article.body, update.body);
  await rejected(send('agent', 'knowledge-restore', { id, version: 3, revision: 1 }), 403);
  await rejected(send('otherAdmin', 'knowledge-restore', { id, version: 3, revision: 1 }), 404);
  await send('manager', 'knowledge-restore', { id, version: 3, revision: 1 });
  await rejected(send('manager', 'knowledge-restore', { id, version: 3, revision: 1 }), 409);
  const data = await knowledgeEditorData(sessions.admin, id);
  assert.equal(data.article.version, 4); assert.equal(data.article.status, 'draft'); assert.equal(data.article.visibility, 'staff');
  assert.equal(data.article.body, original.body); assert.deepEqual(data.revisions.at(-1), original); assert.equal(data.revisions[0].restored_from, 1);
  await rejected(helpData(undefined, slug, { id }), 404);
  await assert.rejects(database().query('UPDATE help_revisions SET body=$1 WHERE article_id=$2', ['Overwrite', id]), /immutable/);
  await assert.rejects(database().query('DELETE FROM help_revisions WHERE article_id=$1', [id]), /immutable/);
  await send('admin', 'knowledge-save', { ...data.article, status: 'archived' });
  await rejected(helpData(sessions.agent, slug, { id }), 404);
});
test('restore rejects an inactive historical owner atomically, then restores original category and owner as a new draft', async () => {
  const id = await create({ title: 'Historical ownership', owner_id: fixture.users.agent.id });
  const original = (await knowledgeEditorData(sessions.admin, id)).revisions[0];
  await send('admin', 'knowledge-category', { name: 'New ownership category' });
  const replacement = (await knowledgeEditorData(sessions.admin)).categories.find(item => item.name === 'New ownership category');
  await send('admin', 'knowledge-save', { ...original, id, version: 1, owner_id: fixture.users.admin.id, category_id: replacement.id, status: 'published' });
  const before = await knowledgeEditorData(sessions.admin, id);
  await database().query('UPDATE users SET active=false WHERE id=$1', [fixture.users.agent.id]);
  try {
    await rejected(create({ owner_id: fixture.users.agent.id }), 400);
    await rejected(send('manager', 'knowledge-restore', { id, version: 2, revision: 1 }), 400);
    const after = await knowledgeEditorData(sessions.admin, id);
    assert.deepEqual(after.article, before.article);
    assert.deepEqual(after.revisions, before.revisions);
  } finally { await database().query('UPDATE users SET active=true WHERE id=$1', [fixture.users.agent.id]); }
  await send('manager', 'knowledge-restore', { id, version: 2, revision: 1 });
  const restored = await knowledgeEditorData(sessions.admin, id);
  assert.equal(restored.article.category_id, original.category_id);
  assert.equal(restored.article.owner_id, original.owner_id);
  assert.equal(restored.article.status, 'draft');
  assert.equal(restored.article.version, 3);
  assert.deepEqual(restored.revisions.at(-1), original);
});
test('help loses customer-only access immediately after session revocation', async () => {
  const session = await signIn({ ...fixture.users.customer, password: fixture.password });
  const id = await create({ visibility: 'customer', status: 'published' });
  assert.equal((await helpData(session, slug, { id })).article.id, id);
  const { digest } = await import('../lib/security.ts');
  await database().query('UPDATE sessions SET revoked_at=now() WHERE token_hash=$1', [digest(session)]);
  await rejected(helpData(session, slug, { id }), 404);
});
test('resolution invitations are requester-only, replay-safe, cycle-scoped and never queue mail or leak comments', async () => {
  const ticket = (await mutate(sessions.customer, 'create-ticket', { subject: 'Satisfaction cycles', body: 'Please help', priority: 'normal' })).split('/').pop();
  assert.deepEqual((await ticketData(sessions.customer, ticket)).satisfaction, []);
  const beforeMail = (await database().query('SELECT count(*)::int count FROM mail_outbox')).rows[0].count;
  await mutate(sessions.admin, 'status', { ticket_id: ticket, status: 'resolved' });
  await mutate(sessions.admin, 'status', { ticket_id: ticket, status: 'resolved' });
  const first = (await ticketData(sessions.customer, ticket)).satisfaction[0];
  assert.equal(first.cycle, 1);
  await mutate(sessions.admin, 'ticket-grant', { ticket_id: ticket, kind: 'user', target_id: fixture.users.colleague.id });
  const answer = { invitation_id: first.id, rating: '5', comment: 'Private satisfaction comment' };
  await rejected(send('colleague', 'satisfaction-answer', answer), 404);
  await rejected(send('otherCustomer', 'satisfaction-answer', answer), 404);
  await rejected(send('admin', 'satisfaction-answer', answer), 403);
  await rejected(send('customer', 'satisfaction-answer', { ...answer, rating: '6' }), 400);
  const results = await Promise.all([send('customer', 'satisfaction-answer', answer), send('customer', 'satisfaction-answer', answer)]);
  assert.deepEqual(results, [`/tickets/${ticket}`, `/tickets/${ticket}`]);
  const recorded = (await ticketData(sessions.customer, ticket)).satisfaction[0];
  await rejected(send('customer', 'satisfaction-answer', { ...answer, rating: '1' }), 409);
  await rejected(send('customer', 'satisfaction-answer', { ...answer, comment: 'Altered' }), 409);
  await mutate(sessions.customer, 'status', { ticket_id: ticket, status: 'open' });
  await mutate(sessions.admin, 'status', { ticket_id: ticket, status: 'resolved' });
  const history = (await ticketData(sessions.customer, ticket)).satisfaction;
  assert.equal(history.length, 2); assert.equal(history[0].cycle, 2); assert.equal(history[0].rating, null); assert.deepEqual(history[1], recorded);
  await send('customer', 'satisfaction-answer', { invitation_id: history[0].id, rating: '3' });
  await send('customer', 'satisfaction-answer', answer);
  assert.deepEqual((await ticketData(sessions.customer, ticket)).satisfaction[1], recorded);
  for (const key of ['admin', 'colleague']) {
    const data = await ticketData(sessions[key], ticket);
    assert.deepEqual(data.satisfaction, []); assert.equal(JSON.stringify(data).includes(answer.comment), false);
  }
  assert.equal((await database().query('SELECT count(*)::int count FROM mail_outbox')).rows[0].count, beforeMail);
  assert.equal((await database().query('SELECT count(*)::int count FROM satisfaction_invitations WHERE ticket_id=$1', [ticket])).rows[0].count, 2);
  await assert.rejects(database().query('UPDATE satisfaction_invitations SET comment=$1 WHERE id=$2', ['rewrite', first.id]), /rewritten/);
});
test('satisfaction eligibility excludes inactive requesters and merged tickets; close and concurrent answers preserve cycle history', async () => {
  const createTicket = async subject => (await mutate(sessions.customer, 'create-ticket', { subject, body: 'Eligibility check', priority: 'normal' })).split('/').pop();
  const inactive = await createTicket('Inactive requester resolution');
  await database().query('UPDATE users SET active=false WHERE id=$1', [fixture.users.customer.id]);
  try { await mutate(sessions.admin, 'status', { ticket_id: inactive, status: 'resolved' }); }
  finally { await database().query('UPDATE users SET active=true WHERE id=$1', [fixture.users.customer.id]); }
  assert.deepEqual((await ticketData(sessions.customer, inactive)).satisfaction, []);
  const primary = await createTicket('Primary satisfaction cycle'), secondary = await createTicket('Merged satisfaction exclusion');
  await send('admin', 'merge', { ticket_id: secondary, version: 1, primary_id: primary, primary_version: 1 });
  await rejected(mutate(sessions.admin, 'status', { ticket_id: secondary, status: 'resolved' }), 409);
  assert.deepEqual((await ticketData(sessions.customer, secondary)).satisfaction, []);
  await mutate(sessions.admin, 'status', { ticket_id: primary, status: 'resolved' });
  const invitation = (await ticketData(sessions.customer, primary)).satisfaction[0];
  const previousClose = process.env.TICKET_CLOSE_AFTER_HOURS;
  process.env.TICKET_CLOSE_AFTER_HOURS = '0';
  try { await mutate(sessions.admin, 'status', { ticket_id: primary, status: 'closed' }); }
  finally { if (previousClose === undefined) delete process.env.TICKET_CLOSE_AFTER_HOURS; else process.env.TICKET_CLOSE_AFTER_HOURS = previousClose; }
  assert.deepEqual((await ticketData(sessions.customer, primary)).satisfaction, [invitation]);
  await rejected(mutate(sessions.admin, 'status', { ticket_id: primary, status: 'resolved' }), 409);
  await mutate(sessions.customer, 'status', { ticket_id: primary, status: 'open' });
  const answers = await Promise.allSettled(['2', '4'].map(rating => send('customer', 'satisfaction-answer', { invitation_id: invitation.id, rating })));
  assert.equal(answers.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(answers.find(result => result.status === 'rejected').reason.status, 409);
  const recorded = (await ticketData(sessions.customer, primary)).satisfaction[0];
  await mutate(sessions.admin, 'status', { ticket_id: primary, status: 'resolved' });
  const history = (await ticketData(sessions.customer, primary)).satisfaction;
  assert.equal(history.length, 2);
  assert.equal(history[0].cycle, 2);
  assert.deepEqual(history[1], recorded);
  const revoked = await signIn({ ...fixture.users.customer, password: fixture.password });
  const { digest } = await import('../lib/security.ts');
  await database().query('UPDATE sessions SET revoked_at=now() WHERE token_hash=$1', [digest(revoked)]);
  await rejected(submit(revoked, 'satisfaction-answer', { actor_id: fixture.users.customer.id, invitation_id: history[0].id, rating: '5' }), 401);
  assert.equal((await ticketData(sessions.customer, primary)).satisfaction[0].rating, null);
});
