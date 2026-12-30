import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { database } from '../lib/db.ts';
import { signIn } from '../lib/auth.ts';
import { directory, ticketData, workspaceData } from '../lib/resolve.ts';
import { mutate } from './ticket-actions.mjs';

const rejected = (promise, status) => assert.rejects(promise, error => error.status === status);

const everyStaff = ['admin', 'manager', 'agent', 'outsideManager', 'outsideAgent'], strangers = ['customer', 'colleague', 'otherAdmin', 'otherManager', 'otherAgent', 'otherCustomer'];
/** A request without a group reaches all staff, and whoever is assigned can open the ticket. Nobody else gains anything. */
async function waitingCases(fixture, sessions, requester) {
  const id = key => fixture.users[key].id, version = async ticket => (await ticketData(sessions.admin, ticket)).ticket.version;
  const create = async subject => (await mutate(sessions.admin, 'create-ticket', { subject, body: 'Waiting for anyone', requester_id: requester.id })).split('/').pop();
  const listed = async (key, queue, ticket) => (await workspaceData(sessions[key], { queue, search: 'waitingword' })).tickets.some(row => row.id === ticket);
  const agrees = async key => {
    const open = (await workspaceData(sessions[key], 'open')), rows = (await workspaceData(sessions[key], { queue: 'open', page_size: '100' })).tickets;
    assert.equal(open.counts.open, rows.length); assert.equal(open.counts.unassigned, rows.filter(row => !row.assignee_id).length); assert.equal(open.counts.mine, rows.filter(row => row.assignee_id === id(key)).length);
  };
  const waiting = await create('Waitingword request');
  for (const key of everyStaff) {
    const data = await ticketData(sessions[key], waiting);
    assert.ok(data.canAssign && await listed(key, 'unassigned', waiting), key);
    assert.deepEqual([...new Set(data.teams.filter(person => person.group_id === null).map(person => person.id))].sort(), data.mentionChoices.map(person => person.id).sort());
    await agrees(key);
  }
  for (const key of strangers) {
    await rejected(ticketData(sessions[key], waiting), 404); assert.ok(!await listed(key, 'all', waiting), key);
    for (const operation of ['reply', 'status']) await rejected(mutate(sessions[key], operation, { ticket_id: waiting, body: 'No', status: 'resolved' }), 404);
    if (fixture.users[key].role !== 'customer') await rejected(mutate(sessions[key], 'assign', { ticket_id: waiting, assignee_id: id(key), priority: 'normal' }), 404);
  }
  // Two people take it at the same moment: one gets it, the other hears that it changed.
  const seen = await version(waiting), take = key => mutate(sessions[key], 'assign', { ticket_id: waiting, group_id: '', assignee_id: id(key), priority: 'normal', version: seen });
  const race = await Promise.allSettled([take('agent'), take('outsideAgent')]), won = race[0].status === 'fulfilled' ? 'agent' : 'outsideAgent';
  assert.equal(race.filter(item => item.status === 'fulfilled').length, 1); assert.equal(race.find(item => item.status === 'rejected').reason.status, 409);
  assert.equal((await ticketData(sessions[won], waiting)).ticket.assignee_id, id(won)); assert.ok(await listed(won, 'mine', waiting) && !await listed(won, 'unassigned', waiting));
  for (const operation of ['reply', 'note', 'classify']) await mutate(sessions[won], operation, { ticket_id: waiting, body: 'I have it', category: 'Taken', actor_id: id(won), version: await version(waiting) });
  // Only active staff of this business can get it.
  for (const target of ['otherAgent', 'customer']) await rejected(mutate(sessions.agent, 'assign', { ticket_id: waiting, group_id: '', assignee_id: id(target), priority: 'normal' }), 400);
  // In a group it is limited to that group again, and the way back needs an administrator.
  await rejected(mutate(sessions.agent, 'assign', { ticket_id: waiting, group_id: fixture.groups.cedar, assignee_id: id('outsideAgent'), priority: 'normal' }), 400);
  await mutate(sessions.agent, 'assign', { ticket_id: waiting, group_id: fixture.groups.cedar, assignee_id: id('agent'), priority: 'normal' });
  for (const key of ['outsideAgent', 'outsideManager']) { await rejected(ticketData(sessions[key], waiting), 404); assert.ok(!await listed(key, 'all', waiting)); await agrees(key); }
  await rejected(mutate(sessions.agent, 'assign', { ticket_id: waiting, group_id: '', priority: 'normal' }), 403);
  // Who leaves the group is taken off its tickets and out of them.
  await mutate(sessions.admin, 'membership', { group_id: fixture.groups.cedar, user_id: id('agent'), remove: 'yes' });
  await rejected(ticketData(sessions.agent, waiting), 404); assert.equal((await ticketData(sessions.admin, waiting)).ticket.assignee_id, null);
  // Somebody in no group at all still sees and takes what waits.
  const free = await create('Waitingword second');
  assert.ok(await listed('agent', 'unassigned', free));
  const [left] = (await workspaceData(sessions.agent, { queue: 'unassigned', search: 'waitingword' })).tickets;
  assert.equal(left.id, free); assert.ok((await workspaceData(sessions.agent)).assignees.some(person => person.id === id('agent')));
  await mutate(sessions.agent, 'bulk-update', { actor_id: id('agent'), tickets: JSON.stringify([{ id: free, version: left.version }]), field: 'assignment', assignee_id: id('agent') });
  assert.ok(await listed('agent', 'mine', free)); await agrees('agent');
  // Tickets that were already given to somebody outside the group open for that person, and for nobody else.
  await database().query('UPDATE tickets SET assignee_id=$2 WHERE id=$1', [waiting, id('outsideAgent')]);
  assert.ok((await ticketData(sessions.outsideAgent, waiting)).ticket.id === waiting && await listed('outsideAgent', 'mine', waiting)); await agrees('outsideAgent');
  assert.equal((await ticketData(sessions.outsideAgent, waiting)).canAssign, false);
  for (const key of ['agent', 'outsideManager']) await rejected(ticketData(sessions[key], waiting), 404);
  await mutate(sessions.admin, 'membership', { group_id: fixture.groups.cedar, user_id: id('agent') });
  // Archived means gone for everybody, also for the person it is assigned to.
  await database().query('UPDATE tickets SET archived_at=now() WHERE id=ANY($1)', [[waiting, free]]);
  for (const key of ['admin', 'agent', 'outsideAgent']) for (const ticket of [waiting, free]) await rejected(ticketData(sessions[key], ticket), 404);
}

/** The second of two people hears who was first, and only as much as they may see. */
async function overtakenCases(fixture, sessions, requester) {
  const id = key => fixture.users[key].id, name = async key => (await database().query('SELECT name FROM users WHERE id=$1', [id(key)])).rows[0].name;
  const state = async ticket => (await ticketData(sessions.admin, ticket)).ticket;
  const create = async subject => (await mutate(sessions.admin, 'create-ticket', { subject, body: 'Wanted by two', requester_id: requester.id })).split('/').pop();
  const assign = (key, ticket, version, extra) => mutate(sessions[key], 'assign', { ticket_id: ticket, actor_id: id(key), group_id: '', priority: 'normal', version, ...extra });
  const refused = async (work, message, status = 409) => { const error = await work.then(() => assert.fail('Expected a refusal'), error => error); assert.equal(error.message, message); assert.equal(error.status, status); return error; };
  const lost = 'Your change was not saved.', gone = 'You can no longer open this ticket. It may have been moved or archived.';

  // At the same moment: the one who came second reads the name of the first, who keeps the ticket.
  const wanted = await create('Overtaken request'), { version } = await state(wanted), pair = ['agent', 'manager'];
  const race = await Promise.allSettled(pair.map(key => assign(key, wanted, version, { assignee_id: id(key) }))), first = pair[race.findIndex(item => item.status === 'fulfilled')], second = pair.find(key => key !== first);
  const { reason } = race.find(item => item.status === 'rejected');
  assert.equal(reason.message, `${await name(first)} already took this ticket. ${lost}`); assert.equal(reason.next, 'changed');
  assert.equal((await state(wanted)).assignee_id, id(first));
  for (const [operation, extra] of [['reply', { body: 'Late', submission_id: randomUUID() }], ['status', { status: 'open' }], ['classify', { category: 'Late' }]])
    await refused(mutate(sessions[second], operation, { ticket_id: wanted, actor_id: id(second), version, ...extra }), `${await name(first)} already took this ticket. ${lost}`);
  // Both chose the same person: nothing to complain about, and nothing is written twice.
  const before = await state(wanted);
  await assign(second, wanted, version, { assignee_id: id(first) });
  assert.equal((await state(wanted)).version, before.version);
  // Afterwards the second one can still change it on purpose.
  await assign(second, wanted, before.version, { assignee_id: id(second) }); assert.equal((await state(wanted)).assignee_id, id(second));

  // Given by a third person, to somebody else or to the reader. Then other changes, and one the history does not know.
  const given = await create('Overtaken by an administrator'), seen = (await state(given)).version;
  await assign('admin', given, seen, { assignee_id: id('manager'), priority: 'high' });
  await refused(assign('agent', given, seen, { assignee_id: id('agent') }), `${await name('manager')} is now assigned to this ticket. The priority is now High. ${lost}`);
  await refused(assign('manager', given, seen, { assignee_id: id('agent') }), `This ticket is already assigned to you. The priority is now High. ${lost}`);
  const later = (await state(given)).version;
  await mutate(sessions.admin, 'status', { ticket_id: given, actor_id: id('admin'), version: later, status: 'pending_customer' });
  await refused(assign('agent', given, later, { assignee_id: id('agent') }), `The status is now Pending customer. ${lost}`);
  const last = (await state(given)).version;
  await database().query('UPDATE tickets SET updated_at=now() WHERE id=$1', [given]);
  await refused(assign('agent', given, last, { assignee_id: id('agent') }), 'This conversation changed. Look at what is new, then try again.');

  // Customers never read about staff.
  await mutate(sessions.admin, 'ticket-grant', { ticket_id: given, kind: 'user', target_id: id('customer') });
  const told = await refused(mutate(sessions.customer, 'reply', { ticket_id: given, actor_id: id('customer'), version: seen, body: 'Hello', submission_id: randomUUID() }), 'This conversation changed. Look at what is new, then try again.');
  assert.equal(told.what, '');

  // Several at once: how many, which, and who has them now. The same choice does not stand in the way.
  const other = await create('Overtaken neighbour'), rows = JSON.stringify([{ id: given, version: seen }, { id: other, version: (await state(other)).version }]);
  const bulk = (key, assignee) => mutate(sessions[key], 'bulk-update', { actor_id: id(key), tickets: rows, field: 'assignment', assignee_id: assignee });
  await refused(bulk('agent', id('agent')), `Nothing was changed, because 1 of 2 tickets could not be. #${(await state(given)).number}: now with ${await name('manager')}, status is now Pending customer, priority is now High.`);
  assert.equal((await state(other)).assignee_id, null);
  await bulk('agent', id('manager')); assert.equal((await state(other)).assignee_id, id('manager'));

  // Moved to a group the second person is not in: no name and no group, the same as for a ticket that never was.
  const moved = await create('Overtaken and moved'), open = (await state(moved)).version;
  await assign('admin', moved, open, { group_id: fixture.groups.restricted, assignee_id: id('outsideAgent') });
  for (const ticket of [moved, randomUUID()]) { const error = await refused(assign('agent', ticket, open, { assignee_id: id('agent') }), gone, 404); assert.equal(error.next, 'gone'); assert.equal(error.what, ''); }
  await refused(mutate(sessions.otherAdmin, 'status', { ticket_id: moved, actor_id: id('otherAdmin'), version: open, status: 'open' }), gone, 404);
  await refused(mutate(sessions.customer, 'status', { ticket_id: moved, actor_id: id('customer'), version: open, status: 'open' }), 'Ticket not found or unavailable to your account.', 404);
  await refused(mutate(sessions.agent, 'bulk-update', { actor_id: id('agent'), tickets: JSON.stringify([{ id: moved, version: open }]), field: 'assignment', assignee_id: id('agent') }), 'Nothing was changed. You can no longer open one of them.', 404);
  await database().query('UPDATE tickets SET archived_at=now() WHERE id=ANY($1)', [[wanted, given, other, moved]]);
}

export async function permissionCases(fixture, sessions) {
  await mutate(sessions.admin, 'contact', { name: 'Restricted requester', email: 'restricted-requester@example.invalid', role: 'customer', organization_id: fixture.orgs.beacon });
  const requester = (await directory(sessions.admin)).contacts.find(person => person.email === 'restricted-requester@example.invalid');
  await waitingCases(fixture, sessions, requester);
  await overtakenCases(fixture, sessions, requester);
  const input = { subject: 'Restricted group record', body: 'Scope probe', priority: 'normal', requester_id: requester.id, group_id: fixture.groups.restricted };
  for (const key of ['agent', 'manager']) {
    const permitted = { ...input, requester_id: fixture.users.customer.id, group_id: fixture.groups.cedar };
    const created = (await mutate(sessions[key], 'create-ticket', permitted)).split('/').pop();
    assert.equal((await ticketData(sessions[key], created)).ticket.group_id, fixture.groups.cedar);
    await rejected(mutate(sessions[key], 'create-ticket', { ...permitted, group_id: fixture.groups.restricted }), 404);
    await rejected(mutate(sessions[key], 'create-ticket', { ...permitted, group_id: '' }), 404);
  }
  const restricted = (await mutate(sessions.admin, 'create-ticket', input)).split('/').pop();
  await mutate(sessions.outsideManager, 'note', { ticket_id: restricted, body: 'RESTRICTED-PRIVATE-NOTE' });
  const recordInput = { ticket_id: restricted, group_id: fixture.groups.cedar, assignee_id: fixture.users.agent.id, priority: 'normal', status: 'resolved', body: 'Scope probe' };
  for (const key of ['agent', 'manager', 'otherAdmin', 'otherAgent', 'otherManager', 'otherCustomer', 'customer', 'colleague']) {
    await rejected(ticketData(sessions[key], restricted), 404);
    for (const queue of ['open', 'mine', 'unassigned', 'resolved', 'all']) {
      const data = await workspaceData(sessions[key], queue);
      assert.ok(!data.tickets.some(row => row.id === restricted));
      const all = (await workspaceData(sessions[key], 'all')).tickets;
      assert.equal(data.counts.open, all.filter(row => ['new', 'open', 'pending_customer'].includes(row.status)).length);
      assert.equal(data.counts.resolved, all.filter(row => ['resolved', 'closed'].includes(row.status)).length);
      assert.equal(data.counts.mine, all.filter(row => ['new', 'open', 'pending_customer'].includes(row.status) && row.assignee_id === fixture.users[key].id).length);
      assert.equal(data.counts.unassigned, all.filter(row => ['new', 'open', 'pending_customer'].includes(row.status) && !row.assignee_id).length);
      assert.ok(!JSON.stringify(data).includes('RESTRICTED-PRIVATE-NOTE'));
    }
    for (const operation of ['reply', 'note', 'status', 'assign']) await rejected(mutate(sessions[key], operation, recordInput), fixture.users[key].role === 'customer' && ['note', 'assign'].includes(operation) ? 403 : 404);
  }
  for (const key of ['agent', 'manager']) {
    const data = await directory(sessions[key]);
    assert.ok(!data.contacts.some(person => person.id === requester.id));
    assert.ok(!data.groups.some(group => group.id === fixture.groups.restricted));
    assert.ok(!data.organizations.some(org => org.id === fixture.orgs.beacon));
    assert.ok(!data.members.some(member => member.group_id === fixture.groups.restricted));
    await rejected(workspaceData(sessions[key], 'all', fixture.groups.restricted), 404);
    await rejected(mutate(sessions[key], 'create-ticket', { ...input, group_id: fixture.groups.cedar }), 404);
    for (const operation of ['organization', 'group', 'contact', 'update-contact', 'deactivate-contact', 'activate-contact', 'membership', 'ticket-grant']) await rejected(mutate(sessions[key], operation, {}), 403);
    await mutate(sessions.admin, 'ticket-grant', { ticket_id: restricted, kind: 'user', target_id: fixture.users[key].id });
    assert.equal((await ticketData(sessions[key], restricted)).ticket.id, restricted);
    assert.ok((await ticketData(sessions[key], restricted)).messages.some(message => message.private));
    for (const operation of ['reply', 'note', 'status']) await mutate(sessions[key], operation, recordInput);
    await rejected(mutate(sessions[key], 'assign', recordInput), 404);
    await mutate(sessions.admin, 'ticket-grant', { ticket_id: restricted, kind: 'user', target_id: fixture.users[key].id, remove: 'yes' });
    await rejected(ticketData(sessions[key], restricted), 404);
    await rejected(mutate(sessions[key], 'reply', recordInput), 404);
    assert.ok(!(await directory(sessions[key])).contacts.some(person => person.id === requester.id));
  }
  for (const key of ['outsideAgent', 'outsideManager']) {
    assert.equal((await ticketData(sessions[key], restricted)).ticket.id, restricted);
    const lookup = await ticketData(sessions[key], restricted);
    assert.ok(lookup.teams.every(person => ['outsideAgent', 'outsideManager'].some(key => fixture.users[key].id === person.id)));
    assert.equal(lookup.grants, null);
    for (const operation of ['reply', 'note', 'status']) await mutate(sessions[key], operation, recordInput);
    await mutate(sessions[key], 'assign', { ...recordInput, group_id: fixture.groups.restricted, assignee_id: fixture.users[key].id });
    await rejected(mutate(sessions[key], 'assign', recordInput), 403);
    await rejected(mutate(sessions[key], 'assign', { ...recordInput, group_id: '' }), 403);
    await rejected(mutate(sessions[key], 'assign', { ...recordInput, group_id: fixture.groups.restricted }), 400);
    await mutate(sessions.admin, 'membership', { group_id: fixture.groups.restricted, user_id: fixture.users[key].id, remove: 'yes' });
    await rejected(ticketData(sessions[key], restricted), 404);
    for (const operation of ['reply', 'note', 'status', 'assign']) await rejected(mutate(sessions[key], operation, recordInput), 404);
    assert.ok(!(await workspaceData(sessions[key], 'all')).tickets.some(row => row.id === restricted));
    assert.ok(!(await directory(sessions[key])).groups.some(group => group.id === fixture.groups.restricted));
    await mutate(sessions.admin, 'membership', { group_id: fixture.groups.restricted, user_id: fixture.users[key].id });
  }
  await mutate(sessions.admin, 'ticket-grant', { ticket_id: restricted, kind: 'user', target_id: fixture.users.colleague.id });
  const publicOnly = await ticketData(sessions.colleague, restricted);
  assert.ok(!JSON.stringify(publicOnly).includes('RESTRICTED-PRIVATE-NOTE'));
  assert.equal(publicOnly.grants, null); assert.deepEqual(publicOnly.teams, []); assert.deepEqual(publicOnly.allGroups, []); assert.deepEqual(publicOnly.groups, []);
  for (const operation of ['reply', 'status']) await mutate(sessions.colleague, operation, recordInput);
  for (const operation of ['note', 'assign']) await rejected(mutate(sessions.colleague, operation, recordInput), 403);
  await mutate(sessions.admin, 'ticket-grant', { ticket_id: restricted, kind: 'user', target_id: fixture.users.colleague.id, remove: 'yes' });
  await rejected(ticketData(sessions.colleague, restricted), 404);
  await mutate(sessions.admin, 'ticket-grant', { ticket_id: restricted, kind: 'organization', target_id: fixture.orgs.atlas });
  assert.equal((await ticketData(sessions.colleague, restricted)).ticket.id, restricted);
  assert.ok(!JSON.stringify(await ticketData(sessions.colleague, restricted)).includes('RESTRICTED-PRIVATE-NOTE'));
  await mutate(sessions.admin, 'ticket-grant', { ticket_id: restricted, kind: 'organization', target_id: fixture.orgs.atlas, remove: 'yes' });
  for (const key of ['customer', 'colleague']) {
    await rejected(ticketData(sessions[key], restricted), 404);
    for (const operation of ['reply', 'status']) await rejected(mutate(sessions[key], operation, recordInput), 404);
  }
  for (const [kind, target] of [['user', fixture.users.otherCustomer.id], ['organization', fixture.orgs.harbor]]) {
    await rejected(mutate(sessions.admin, 'ticket-grant', { ticket_id: restricted, kind, target_id: target }), 404);
    await rejected(mutate(sessions.otherAdmin, 'ticket-grant', { ticket_id: restricted, kind, target_id: target }), 404);
  }
  await mutate(sessions.admin, 'contact', { name: 'New real manager', email: 'new-manager@example.invalid', role: 'manager', password: fixture.password });
  const managerSession = await signIn({ workspace: 'synthetic-cedar', email: 'new-manager@example.invalid', password: fixture.password });
  assert.equal((await workspaceData(managerSession)).user.role, 'manager');
  // In no group yet: only what waits without one.
  assert.ok((await workspaceData(managerSession, 'all')).tickets.every(row => row.group_id === null));
  // The filters offer nothing from tickets this person cannot see.
  assert.deepEqual((await workspaceData(managerSession, 'all')).used, { category: [], product: [], tags: [] });
  const manager = (await directory(sessions.admin)).contacts.find(person => person.email === 'new-manager@example.invalid');
  await mutate(sessions.admin, 'ticket-grant', { ticket_id: restricted, kind: 'user', target_id: manager.id });
  assert.equal((await ticketData(managerSession, restricted)).ticket.id, restricted);
  await mutate(sessions.admin, 'deactivate-contact', { id: manager.id });
  for (const read of [() => workspaceData(managerSession), () => directory(managerSession), () => ticketData(managerSession, restricted)]) await rejected(read(), 401);
  for (const operation of ['reply', 'note', 'status', 'assign', 'ticket-grant', 'contact', 'organization', 'group', 'membership', 'update-contact', 'deactivate-contact', 'create-ticket']) await rejected(mutate(managerSession, operation, recordInput), 401);
  const again = () => signIn({ workspace: 'synthetic-cedar', email: 'new-manager@example.invalid', password: fixture.password });
  await rejected(again(), 401);
  await mutate(sessions.admin, 'activate-contact', { id: manager.id });
  // The same person and password, but nothing from before works: only a new sign-in does.
  await rejected(workspaceData(managerSession), 401);
  assert.equal((await ticketData(await again(), restricted)).ticket.id, restricted);
  await rejected(mutate(sessions.admin, 'activate-contact', { id: manager.id }), 409);
  const kinds = (await database().query("SELECT kind FROM operation_events WHERE resource_id=$1 AND kind LIKE 'account-%' ORDER BY id", [manager.id])).rows.map(row => row.kind);
  assert.deepEqual(kinds, ['account-deactivate', 'account-activate']);
  await mutate(sessions.admin, 'deactivate-contact', { id: manager.id });
}
