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

export async function permissionCases(fixture, sessions) {
  await mutate(sessions.admin, 'contact', { name: 'Restricted requester', email: 'restricted-requester@example.invalid', role: 'customer', organization_id: fixture.orgs.beacon });
  const requester = (await directory(sessions.admin)).contacts.find(person => person.email === 'restricted-requester@example.invalid');
  await waitingCases(fixture, sessions, requester);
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
