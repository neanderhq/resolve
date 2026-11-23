import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { actor, admin, staff, rateLimit, type Actor } from './auth.ts';
import { transaction } from './db.ts';
import { AppError, choice, digest, email, hashPassword, password, text, uuid } from './security.ts';

export type Ticket = { id: string; number: string; subject: string; status: string; priority: string; requester_id: string; organization_id: string | null; group_id: string | null; assignee_id: string | null; requester: string; organization: string | null; group_name: string | null; assignee: string | null; updated_at: Date; created_at: Date };
export type Message = { id: string; body: string; private: boolean; author: string; role: string; created_at: Date };
export type Contact = { id: string; name: string; email: string; role: string; organization_id: string | null; organization: string | null; active: boolean };
export type Named = { id: string; name: string };
const visibility = `($2::text='admin'
  OR EXISTS(SELECT 1 FROM ticket_user_grants p WHERE p.tenant_id=t.tenant_id AND p.ticket_id=t.id AND p.user_id=$3)
  OR ($2::text IN ('manager','agent') AND EXISTS(SELECT 1 FROM group_members gm WHERE gm.tenant_id=t.tenant_id AND gm.group_id=t.group_id AND gm.user_id=$3))
  OR ($2::text='customer' AND (t.requester_id=$3 OR EXISTS(SELECT 1 FROM ticket_organization_grants p WHERE p.tenant_id=t.tenant_id AND p.ticket_id=t.id AND p.organization_id=$4))))`;
const ticketSelect = `SELECT t.*,u.name requester,o.name organization,g.name group_name,a.name assignee FROM tickets t
  JOIN users u ON u.tenant_id=t.tenant_id AND u.id=t.requester_id
  LEFT JOIN organizations o ON o.tenant_id=t.tenant_id AND o.id=t.organization_id
  LEFT JOIN groups g ON g.tenant_id=t.tenant_id AND g.id=t.group_id
  LEFT JOIN users a ON a.tenant_id=t.tenant_id AND a.id=t.assignee_id`;
const scope = (user: Actor) => [user.tenant_id, user.role, user.id, user.organization_id];

async function authorized(client: PoolClient, session: string | undefined, write = false) {
  if (session) await client.query(`SELECT ${write ? 'pg_advisory_xact_lock' : 'pg_advisory_xact_lock_shared'}(hashtextextended(tenant_id::text,74283201)) FROM sessions WHERE token_hash=$1`, [digest(session)]);
  return actor(client, session);
}
async function permittedGroups(client: PoolClient, user: Actor) {
  return (await client.query<Named>(`SELECT g.id,g.name FROM groups g WHERE g.tenant_id=$1 AND
    ($2::text='admin' OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.tenant_id=g.tenant_id AND gm.group_id=g.id AND gm.user_id=$3)) ORDER BY g.name`, [user.tenant_id, user.role, user.id])).rows;
}
async function permittedGroup(client: PoolClient, user: Actor, id: unknown) {
  const group = await reference(client, 'groups', user.tenant_id, id);
  if (user.role !== 'admin' && (!group || !(await permittedGroups(client, user)).some(item => item.id === group))) throw new AppError('Group not found or unavailable to your account.', 404);
  return group;
}
async function visibleContacts(client: PoolClient, user: Actor) {
  return (await client.query<Contact>(`SELECT u.id,u.name,u.email,u.role,u.active,u.organization_id,o.name organization FROM users u
    LEFT JOIN organizations o ON o.id=u.organization_id AND o.tenant_id=u.tenant_id WHERE u.tenant_id=$1 AND
    ($2::text='admin' OR u.id=$3 OR EXISTS(SELECT 1 FROM tickets t WHERE t.tenant_id=$1 AND t.requester_id=u.id AND ${visibility})
    OR EXISTS(SELECT 1 FROM group_members mine JOIN group_members theirs ON theirs.tenant_id=mine.tenant_id AND theirs.group_id=mine.group_id
      WHERE mine.tenant_id=$1 AND mine.user_id=$3 AND theirs.user_id=u.id)) ORDER BY u.name`, scope(user))).rows;
}

async function accessibleTicket(client: PoolClient, user: Actor, id: string, lock = false): Promise<Ticket> {
  const found = await client.query(`${ticketSelect} WHERE t.tenant_id=$1 AND ${visibility} AND t.id=$5 ${lock ? 'FOR UPDATE OF t' : ''}`, [...scope(user), uuid(id)]);
  if (!found.rowCount) throw new AppError('Ticket not found or unavailable to your account.', 404);
  return found.rows[0];
}
export async function workspaceData(session: string | undefined, filter = 'open', groupId = '') {
  return transaction(async client => {
    const user = await authorized(client, session);
    if (groupId) { staff(user); await permittedGroup(client, user, groupId); }
    const queue = choice(filter, ['open', 'mine', 'unassigned', 'resolved', 'all']);
    const tickets = await client.query<Ticket>(`${ticketSelect} WHERE t.tenant_id=$1 AND ${visibility}
      AND ($5='all' OR ($5='open' AND t.status='open') OR ($5='resolved' AND t.status='resolved')
      OR ($5='mine' AND t.assignee_id=$3 AND t.status='open') OR ($5='unassigned' AND t.assignee_id IS NULL AND t.status='open'))
      AND ($6::uuid IS NULL OR t.group_id=$6) ORDER BY t.updated_at DESC LIMIT 200`, [...scope(user), queue, groupId || null]);
    const counts = await client.query(`SELECT count(*) FILTER(WHERE t.status='open')::int open,
      count(*) FILTER(WHERE t.status='resolved')::int resolved,
      count(*) FILTER(WHERE t.status='open' AND t.assignee_id=$3)::int mine,
      count(*) FILTER(WHERE t.status='open' AND t.assignee_id IS NULL)::int unassigned
      FROM tickets t WHERE t.tenant_id=$1 AND ${visibility} AND ($5::uuid IS NULL OR t.group_id=$5)`, [...scope(user), groupId || null]);
    const groups = user.role !== 'customer' ? await permittedGroups(client, user) : [];
    return { user, tickets: tickets.rows, counts: counts.rows[0] as Record<string, number>, groups };
  });
}
export async function directory(session: string | undefined) {
  return transaction(async client => {
    const user = await authorized(client, session); staff(user);
    const contacts = await visibleContacts(client, user);
    const organizations = await client.query<Named>(`SELECT o.id,o.name FROM organizations o WHERE o.tenant_id=$1 AND
      ($2::text='admin' OR EXISTS(SELECT 1 FROM tickets t WHERE t.tenant_id=$1 AND t.organization_id=o.id AND ${visibility})) ORDER BY o.name`, scope(user));
    const groups = await permittedGroups(client, user);
    const members = await client.query<{ group_id: string; user_id: string }>('SELECT group_id,user_id FROM group_members WHERE tenant_id=$1 AND group_id=ANY($2::uuid[])', [user.tenant_id, groups.map(group => group.id)]);
    return { user, contacts, organizations: organizations.rows, groups, members: members.rows };
  });
}
export async function ticketData(session: string | undefined, id: string) {
  return transaction(async client => {
    const user = await authorized(client, session), ticket = await accessibleTicket(client, user, id);
    const messages = await client.query<Message>(`SELECT m.id,m.body,m.private,m.created_at,u.name author,u.role FROM messages m
      JOIN users u ON u.id=m.author_id AND u.tenant_id=m.tenant_id WHERE m.tenant_id=$1 AND m.ticket_id=$2
      AND ($3::text <> 'customer' OR NOT m.private) ORDER BY m.created_at,m.id`, [user.tenant_id, ticket.id, user.role]);
    const groups = user.role === 'customer' ? [] : await permittedGroups(client, user);
    const canAssign = user.role === 'admin' || groups.some(group => group.id === ticket.group_id);
    const assignees = !canAssign || user.role === 'customer' ? [] : (await client.query<Named>(`SELECT u.id,u.name FROM users u WHERE u.tenant_id=$1 AND u.active AND u.role IN ('admin','manager','agent')
      AND (($2::uuid IS NULL AND $3::text='admin') OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.tenant_id=u.tenant_id AND gm.group_id=$2 AND gm.user_id=u.id)) ORDER BY u.name`, [user.tenant_id, ticket.group_id, user.role])).rows;
    const grants = user.role === 'admin' ? {
      users: (await client.query<{ id: string; name: string }>(`SELECT u.id,u.name FROM ticket_user_grants p JOIN users u ON u.tenant_id=p.tenant_id AND u.id=p.user_id WHERE p.tenant_id=$1 AND p.ticket_id=$2`, [user.tenant_id, ticket.id])).rows,
      organizations: (await client.query<Named>(`SELECT o.id,o.name FROM ticket_organization_grants p JOIN organizations o ON o.tenant_id=p.tenant_id AND o.id=p.organization_id WHERE p.tenant_id=$1 AND p.ticket_id=$2`, [user.tenant_id, ticket.id])).rows,
    } : null;
    return { user, ticket, messages: messages.rows, groups, assignees, canAssign, grants };
  });
}
async function customer(client: PoolClient, tenant: string, id: unknown) {
  const result = await client.query(`SELECT id,organization_id FROM users WHERE tenant_id=$1 AND id=$2 AND role='customer' AND active FOR SHARE`, [tenant, uuid(id)]);
  if (!result.rowCount) throw new AppError('Choose an active customer in this business.');
  return result.rows[0] as { id: string; organization_id: string | null };
}
async function reference(client: PoolClient, table: 'organizations' | 'groups', tenant: string, id: unknown) {
  if (!id) return null;
  const result = await client.query(`SELECT id FROM ${table} WHERE tenant_id=$1 AND id=$2`, [tenant, uuid(id)]);
  if (!result.rowCount) throw new AppError('The selected record is not in your business.');
  return id as string;
}
export async function mutate(session: string | undefined, operation: string, input: Record<string, unknown>) {
  const authenticated = await transaction(client => actor(client, session));
  await rateLimit(`write:${authenticated.tenant_id}:${authenticated.id}`, 120);
  return transaction(async client => {
    const user = await authorized(client, session, true);
    if (operation === 'create-ticket') {
      const requester = user.role === 'customer' ? user : await customer(client, user.tenant_id, input.requester_id);
      if (user.role !== 'customer' && user.role !== 'admin' && !(await visibleContacts(client, user)).some(person => person.id === requester.id)) throw new AppError('Customer not found or unavailable to your account.', 404);
      const group = user.role === 'customer' ? null : await permittedGroup(client, user, input.group_id);
      const id = randomUUID();
      await client.query(`INSERT INTO tickets(id,tenant_id,requester_id,organization_id,subject,priority,group_id) VALUES($1,$2,$3,$4,$5,$6,$7)`, [id, user.tenant_id, requester.id, requester.organization_id, text(input.subject, 'Subject', 200), choice(input.priority || 'normal', ['low', 'normal', 'high', 'urgent']), group]);
      await client.query(`INSERT INTO messages(id,tenant_id,ticket_id,author_id,body) VALUES($1,$2,$3,$4,$5)`, [randomUUID(), user.tenant_id, id, user.id, text(input.body, 'Description', 20000)]);
      return `/tickets/${id}`;
    }
    if (['reply', 'note', 'status', 'assign'].includes(operation)) {
      if (operation === 'note' || operation === 'assign') staff(user);
      const ticket = await accessibleTicket(client, user, uuid(input.ticket_id), true);
      if (operation === 'reply' || operation === 'note') {
        await client.query('INSERT INTO messages(id,tenant_id,ticket_id,author_id,body,private) VALUES($1,$2,$3,$4,$5,$6)', [randomUUID(), user.tenant_id, ticket.id, user.id, text(input.body, 'Message', 20000), operation === 'note']);
      }
      if (operation === 'status') {
        const status = choice(input.status, ['open', 'resolved']);
        await client.query('UPDATE tickets SET status=$1 WHERE tenant_id=$2 AND id=$3', [status, user.tenant_id, ticket.id]);
      }
      if (operation === 'assign') {
        const group = await reference(client, 'groups', user.tenant_id, input.group_id);
        if (user.role !== 'admin') {
          await permittedGroup(client, user, ticket.group_id);
          if (group !== ticket.group_id) throw new AppError('Only administrators can move tickets between groups or triage.', 403);
        }
        const assignee = input.assignee_id ? uuid(input.assignee_id) : null;
        if (assignee) {
          const valid = await client.query(`SELECT id FROM users WHERE tenant_id=$1 AND id=$2 AND role IN ('admin','manager','agent') AND active
            AND ($3::uuid IS NULL OR EXISTS(SELECT 1 FROM group_members WHERE tenant_id=$1 AND group_id=$3 AND user_id=$2))`, [user.tenant_id, assignee, group]);
          if (!valid.rowCount) throw new AppError('Choose active staff in the selected group, or leave the assignee empty.');
        }
        await client.query('UPDATE tickets SET group_id=$1,assignee_id=$2,priority=$3 WHERE tenant_id=$4 AND id=$5', [group, assignee, choice(input.priority, ['low', 'normal', 'high', 'urgent']), user.tenant_id, ticket.id]);
      }
      await client.query('UPDATE tickets SET updated_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2', [user.tenant_id, ticket.id]);
      return `/tickets/${ticket.id}`;
    }
    admin(user);
    if (operation === 'ticket-grant') {
      const ticket = await accessibleTicket(client, user, uuid(input.ticket_id), true);
      const kind = choice(input.kind, ['user', 'organization']);
      const target = uuid(input.target_id);
      const table = kind === 'user' ? 'ticket_user_grants' : 'ticket_organization_grants';
      const column = kind === 'user' ? 'user_id' : 'organization_id';
      const source = kind === 'user' ? 'users' : 'organizations';
      const found = await client.query(`SELECT id FROM ${source} WHERE tenant_id=$1 AND id=$2 ${kind === 'user' && input.remove !== 'yes' ? 'AND active' : ''}`, [user.tenant_id, target]);
      if (!found.rowCount) throw new AppError('Grant target not found in this business.', 404);
      if (input.remove === 'yes') await client.query(`DELETE FROM ${table} WHERE tenant_id=$1 AND ticket_id=$2 AND ${column}=$3`, [user.tenant_id, ticket.id, target]);
      else await client.query(`INSERT INTO ${table}(tenant_id,ticket_id,${column},granted_by) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [user.tenant_id, ticket.id, target, user.id]);
      return `/tickets/${ticket.id}`;
    }
    if (operation === 'organization' || operation === 'group') {
      if (operation === 'group') admin(user);
      const table = operation === 'group' ? 'groups' : 'organizations';
      if (input.id) {
        const result = await client.query(`UPDATE ${table} SET name=$1 WHERE tenant_id=$2 AND id=$3`, [text(input.name, 'Name'), user.tenant_id, uuid(input.id)]);
        if (!result.rowCount) throw new AppError('Record not found.', 404);
      } else await client.query(`INSERT INTO ${table}(id,tenant_id,name) VALUES($1,$2,$3)`, [randomUUID(), user.tenant_id, text(input.name, 'Name')]);
    } else if (operation === 'contact') {
      const role = choice(input.role || 'customer', ['customer', 'agent', 'manager', 'admin']);
      if (role !== 'customer' || input.password) admin(user);
      const organization = role === 'customer' ? await reference(client, 'organizations', user.tenant_id, input.organization_id) : null;
      const hashed = input.password ? await hashPassword(password(input.password)) : null;
      await client.query(`INSERT INTO users(id,tenant_id,name,email,role,organization_id,password_hash) VALUES($1,$2,$3,$4,$5,$6,$7)`, [randomUUID(), user.tenant_id, text(input.name, 'Name'), email(input.email), role, organization, hashed]);
    } else if (operation === 'update-contact') {
      const target = await client.query('SELECT role FROM users WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [user.tenant_id, uuid(input.id)]);
      if (!target.rowCount) throw new AppError('Contact not found.', 404);
      if (target.rows[0].role !== 'customer') admin(user);
      const organization = target.rows[0].role === 'customer' ? await reference(client, 'organizations', user.tenant_id, input.organization_id) : null;
      await client.query('UPDATE users SET name=$1,organization_id=$2 WHERE tenant_id=$3 AND id=$4', [text(input.name, 'Name'), organization, user.tenant_id, input.id]);
    } else if (operation === 'deactivate-contact') {
      admin(user);
      const target = uuid(input.id);
      if (target === user.id) throw new AppError('You cannot deactivate your own account.');
      const updated = await client.query('UPDATE users SET active=false WHERE tenant_id=$1 AND id=$2', [user.tenant_id, target]);
      if (!updated.rowCount) throw new AppError('Contact not found.', 404);
      await client.query('UPDATE sessions SET revoked_at=now() WHERE tenant_id=$1 AND user_id=$2', [user.tenant_id, target]);
      await client.query('UPDATE recovery_tokens SET used_at=now() WHERE tenant_id=$1 AND user_id=$2 AND used_at IS NULL', [user.tenant_id, target]);
    } else if (operation === 'membership') {
      admin(user);
      const group = await reference(client, 'groups', user.tenant_id, input.group_id);
      if (!group) throw new AppError('Choose a group.');
      const target = await client.query(`SELECT id FROM users WHERE tenant_id=$1 AND id=$2 AND role IN ('admin','manager','agent') AND active`, [user.tenant_id, uuid(input.user_id)]);
      if (!target.rowCount) throw new AppError('Choose active staff in your business.');
      if (input.remove === 'yes') {
        await client.query('DELETE FROM group_members WHERE tenant_id=$1 AND group_id=$2 AND user_id=$3', [user.tenant_id, group, input.user_id]);
        await client.query('UPDATE tickets SET assignee_id=NULL WHERE tenant_id=$1 AND group_id=$2 AND assignee_id=$3', [user.tenant_id, group, input.user_id]);
      } else await client.query('INSERT INTO group_members(tenant_id,group_id,user_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [user.tenant_id, group, input.user_id]);
    } else throw new AppError('Unknown action.', 404);
    return '/manage';
  });
}
