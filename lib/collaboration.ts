import type { PoolClient } from 'pg';
import { AppError, text, uuid } from './security.ts';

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
