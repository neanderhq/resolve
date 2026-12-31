import type { PoolClient } from 'pg';
import { AppError, text, uuid } from './security.ts';

/** Who may open a ticket. Staff: administrators all; others the tickets of their groups, those without a group, and those assigned to them. */
export function ticketVisibility(role: string, userId: string, organizationId: string) {
  const access = (ticket: 't' | 'parent') => `${ticket}.archived_at IS NULL AND (${role}='admin'
    OR EXISTS(SELECT 1 FROM ticket_user_grants p WHERE p.tenant_id=${ticket}.tenant_id AND p.ticket_id=${ticket}.id AND p.user_id=${userId})
    OR (${role} IN ('manager','agent') AND (${ticket}.group_id IS NULL OR ${ticket}.assignee_id=${userId}
      OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.tenant_id=${ticket}.tenant_id AND gm.group_id=${ticket}.group_id AND gm.user_id=${userId})))
    OR (${role}='customer' AND (${ticket}.requester_id=${userId} OR EXISTS(SELECT 1 FROM ticket_organization_grants p WHERE p.tenant_id=${ticket}.tenant_id AND p.ticket_id=${ticket}.id AND p.organization_id=${organizationId}))))`;
  return `${access('t')} AND (t.merged_into IS NULL OR EXISTS(
    SELECT 1 FROM tickets parent WHERE parent.tenant_id=t.tenant_id AND parent.id=t.merged_into AND ${access('parent')}))`;
}

export function mentionIds(value: unknown) {
  let parsed: unknown;
  try { parsed = JSON.parse(text(value ?? '[]', 'Mentions', 1000)); } catch { throw new AppError('Choose staff from this ticket’s mention list.'); }
  if (!Array.isArray(parsed) || parsed.length > 20) throw new AppError('Choose up to 20 staff to notify.');
  const ids = parsed.map(id => uuid(id));
  if (new Set(ids).size !== ids.length) throw new AppError('Choose each staff member only once.');
  return ids.sort();
}
export function writableTicket(ticket: { merged_into: string | null }) {
  if (ticket.merged_into) throw new AppError('Merged conversations are read-only. Open the primary ticket to continue.', 409);
}
export async function compatibleAccess(client: PoolClient, tenant: string, first: string, second: string) {
  for (const [table, column] of [['ticket_user_grants', 'user_id'], ['ticket_organization_grants', 'organization_id'], ['ticket_cc', 'user_id']]) {
    const result = await client.query(`SELECT ${column} FROM ${table} WHERE tenant_id=$1 AND ticket_id=ANY($2::uuid[]) GROUP BY ${column} HAVING count(*)<>2`, [tenant, [first, second]]);
    if (result.rowCount) throw new AppError('Tickets have incompatible person grants, organization grants or CC. Merging must not widen access.', 409);
  }
}
