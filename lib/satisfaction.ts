import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Actor } from './auth.ts';
import { AppError, uuid } from './security.ts';
import { satisfactionAnswer } from './knowledge-rules.ts';

export type Invitation = { id: string; cycle: number; rating: number | null; comment: string; resolved_at: Date; answered_at: Date | null };
export async function inviteSatisfaction(client: PoolClient, tenant: string, ticket: { id: string; requester_id: string; status: string; merged_into: string | null }, status: string) {
  if (status !== 'resolved' || ['resolved', 'closed'].includes(ticket.status) || ticket.merged_into) return;
  await client.query(`INSERT INTO satisfaction_invitations(id,tenant_id,ticket_id,requester_id,cycle)
    SELECT $1,$2,$3,u.id,COALESCE((SELECT max(cycle) FROM satisfaction_invitations WHERE tenant_id=$2 AND ticket_id=$3),0)+1
    FROM users u WHERE u.tenant_id=$2 AND u.id=$4 AND u.active AND u.role='customer'`, [randomUUID(), tenant, ticket.id, ticket.requester_id]);
}
export async function ticketSatisfaction(client: PoolClient, user: Actor, ticket: { id: string; requester_id: string }) {
  if (user.role !== 'customer' || user.id !== ticket.requester_id) return [];
  return (await client.query<Invitation>('SELECT id,cycle,rating,comment,resolved_at,answered_at FROM satisfaction_invitations WHERE tenant_id=$1 AND ticket_id=$2 AND requester_id=$3 ORDER BY cycle DESC', [user.tenant_id, ticket.id, user.id])).rows;
}
export async function answerSatisfaction(client: PoolClient, user: Actor, input: Record<string, unknown>) {
  if (user.role !== 'customer') throw new AppError('Only the ticket requester can rate this conversation.', 403);
  if (input.actor_id !== user.id) throw new AppError('The signed-in account changed. Reload before saving.', 409);
  const invitation = (await client.query<Invitation & { ticket_id: string }>(`SELECT s.* FROM satisfaction_invitations s JOIN tickets t ON t.tenant_id=s.tenant_id AND t.id=s.ticket_id
    WHERE s.tenant_id=$1 AND s.id=$2 AND s.requester_id=$3 AND t.requester_id=$3 AND t.archived_at IS NULL
      AND NOT EXISTS(SELECT 1 FROM tickets parent WHERE parent.tenant_id=t.tenant_id AND parent.id=t.merged_into AND parent.archived_at IS NOT NULL) FOR UPDATE OF s`, [user.tenant_id, uuid(input.invitation_id), user.id])).rows[0];
  if (!invitation) throw new AppError('Invitation not found.', 404);
  const answer = satisfactionAnswer(input);
  if (invitation.answered_at) {
    if (invitation.rating !== answer.rating || invitation.comment !== answer.comment) throw new AppError('This invitation already has a different response.', 409);
  } else await client.query('UPDATE satisfaction_invitations SET rating=$3,comment=$4,answered_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2', [user.tenant_id, invitation.id, answer.rating, answer.comment]);
  return `/tickets/${invitation.ticket_id}`;
}
