import type { PoolClient } from 'pg';
import type { Actor } from './auth.ts';
import { AppError } from './security.ts';

/** Somebody else saved first, so this was not saved. `what` says what is different now, when it is known. */
export class Overtaken extends AppError {
  what: string; next: 'changed' | 'gone';
  constructor(what = '', next: 'changed' | 'gone' = 'changed') {
    super(next === 'gone' ? 'You can no longer open this ticket. It may have been moved or archived.' : what ? `${what} Your change was not saved.` : 'This conversation changed. Look at what is new, then try again.', next === 'gone' ? 404 : 409);
    this.what = what; this.next = next;
  }
}
type Current = { id: string; version: number; status: string; priority: string; group_id: string | null; assignee_id: string | null; category: string; product: string; tags: string[] };
const words = (value: string) => value.charAt(0).toUpperCase() + value.slice(1).replaceAll('_', ' ');

/** What is different on a ticket since the version somebody has on screen, as its history tells. Only for staff who may open the ticket now. */
export async function changesSince(client: PoolClient, user: Actor, ticket: Current, seen: number) {
  if (user.role === 'customer') return [];
  const events = (await client.query<{ actor_id: string; before_data: Partial<Current>; after_data: Partial<Current> }>(`SELECT actor_id,before_data,after_data FROM ticket_events WHERE tenant_id=$1 AND ticket_id=$2
    AND jsonb_typeof(after_data->'version')='number' AND (after_data->>'version')::int>$3 ORDER BY (after_data->>'version')::int`, [user.tenant_id, ticket.id, seen])).rows;
  const before = events[0]?.before_data;
  if (!before) return [];
  const differs = (key: keyof Current) => key in before && JSON.stringify(before[key]) !== JSON.stringify(ticket[key]);
  const changes: { long: string; short: string }[] = [];
  if (differs('assignee_id')) {
    if (!ticket.assignee_id) changes.push({ long: 'This ticket has no assignee now.', short: 'unassigned now' });
    else if (ticket.assignee_id === user.id) changes.push({ long: 'This ticket is already assigned to you.', short: 'already yours' });
    else {
      const name = (await client.query<{ name: string }>('SELECT name FROM users WHERE tenant_id=$1 AND id=$2', [user.tenant_id, ticket.assignee_id])).rows[0].name;
      // They took it when they gave it to themselves. Otherwise somebody else did.
      const given = events.findLast(event => event.before_data.assignee_id !== event.after_data.assignee_id);
      const took = given?.after_data.assignee_id === ticket.assignee_id && given.actor_id === ticket.assignee_id;
      changes.push({ long: took ? `${name} already took this ticket.` : `${name} is now assigned to this ticket.`, short: `now with ${name}` });
    }
  }
  if (differs('group_id')) {
    const group = ticket.group_id && (await client.query<{ name: string }>('SELECT name FROM groups WHERE tenant_id=$1 AND id=$2', [user.tenant_id, ticket.group_id])).rows[0].name;
    changes.push(group ? { long: `Its group is now ${group}.`, short: `group is now ${group}` } : { long: 'It is in no group now.', short: 'in no group now' });
  }
  for (const key of ['status', 'priority'] as const) if (differs(key)) changes.push({ long: `The ${key} is now ${words(ticket[key])}.`, short: `${key} is now ${words(ticket[key])}` });
  if (differs('category') || differs('product') || differs('tags')) changes.push({ long: 'Its classification changed.', short: 'classification changed' });
  return changes;
}
/** Stops a change that was made while looking at an older version of the ticket. */
export async function unchanged(client: PoolClient, user: Actor, ticket: Current, version: unknown) {
  if (/^\d+$/.test(String(version)) && Number(version) === ticket.version) return;
  const seen = Number(version);
  throw new Overtaken(Number.isSafeInteger(seen) && seen > 0 ? (await changesSince(client, user, ticket, seen)).map(change => change.long).join(' ') : '');
}
