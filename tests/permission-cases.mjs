import assert from 'node:assert/strict';
import { database } from '../lib/db.ts';
import { signIn } from '../lib/auth.ts';
import { directory, ticketData, workspaceData } from '../lib/resolve.ts';
import { mutate } from './ticket-actions.mjs';

const rejected = (promise, status) => assert.rejects(promise, error => error.status === status);

export async function permissionCases(fixture, sessions) {
  await mutate(sessions.admin, 'contact', { name: 'Restricted requester', email: 'restricted-requester@example.invalid', role: 'customer', organization_id: fixture.orgs.beacon });
  const requester = (await directory(sessions.admin)).contacts.find(person => person.email === 'restricted-requester@example.invalid');
  const triage = (await mutate(sessions.admin, 'create-ticket', { subject: 'Ungrouped triage', body: 'Admin triage only', requester_id: requester.id })).split('/').pop();
  for (const key of ['agent', 'manager']) {
    await rejected(ticketData(sessions[key], triage), 404);
    await mutate(sessions.admin, 'ticket-grant', { ticket_id: triage, kind: 'user', target_id: fixture.users[key].id });
    assert.equal((await ticketData(sessions[key], triage)).ticket.id, triage);
    assert.deepEqual((await ticketData(sessions[key], triage)).teams, []);
    for (const operation of ['reply', 'note', 'status']) await mutate(sessions[key], operation, { ticket_id: triage, body: 'Explicit triage grant', status: 'resolved' });
    await rejected(mutate(sessions[key], 'assign', { ticket_id: triage, group_id: fixture.groups.cedar, priority: 'normal' }), 404);
    await mutate(sessions.admin, 'ticket-grant', { ticket_id: triage, kind: 'user', target_id: fixture.users[key].id, remove: 'yes' });
    await rejected(ticketData(sessions[key], triage), 404);
  }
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
  assert.equal((await workspaceData(managerSession, 'all')).tickets.length, 0);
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
