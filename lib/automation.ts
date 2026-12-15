import { randomUUID } from 'node:crypto';
import { database, transaction } from './db.ts';
import { refreshSlaInAutomation, type PolicyRecord } from './sla.ts';

export async function runAutomation(limit = 100, tenantId: string | null = null) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new Error('Choose an automation batch size from 1 to 1000.');
  const candidates = (await database().query<{ tenant_id: string; id: string }>(`SELECT t.tenant_id,t.id FROM tickets t
    LEFT JOIN ticket_sla s ON s.tenant_id=t.tenant_id AND s.ticket_id=t.id
    WHERE ($2::uuid IS NULL OR t.tenant_id=$2) AND (
      (t.archived_at IS NULL AND t.merged_into IS NULL AND t.status<>'closed') OR
      (s.state->'checkpoint'->>'deferred'='true' AND EXISTS (
        SELECT 1 FROM sla_events WHERE tenant_id=t.tenant_id AND ticket_id=t.id
          AND id>COALESCE((s.state->'checkpoint'->>'eventId')::bigint,0)
      ))
    ) ORDER BY COALESCE(s.calculated_at,'-infinity'::timestamptz),t.id LIMIT $1`, [limit, tenantId])).rows;
  let actions = 0;
  for (const candidate of candidates) actions += await transaction(async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,74283201))', [candidate.tenant_id]);
    const ticket = (await client.query<{ id: string; status: string; priority: string; group_id: string | null; assignee_id: string | null; merged_into: string | null; archived_at: Date | null }>('SELECT id,status,priority,group_id,assignee_id,merged_into,archived_at FROM tickets WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [candidate.tenant_id, candidate.id])).rows[0];
    if (!ticket) return 0;
    const tenant = candidate.tenant_id;
    let state = await refreshSlaInAutomation(client, tenant, ticket.id);
    if (ticket.archived_at || ticket.merged_into || ticket.status === 'closed') return 0;
    if (!state.policy) return 0;
    const policy = (await client.query<PolicyRecord>('SELECT * FROM sla_policies WHERE tenant_id=$1 AND id=$2 AND enabled', [tenant, state.policy.id])).rows[0];
    if (!policy) return 0;
    let applied = 0;
    const record = async (key: string, kind: string, detail: string) => {
      const saved = await client.query(`INSERT INTO automation_actions(id,tenant_id,ticket_id,action_key,kind,detail) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`, [randomUUID(), tenant, ticket.id, key, kind, detail]);
      if (saved.rowCount) applied++;
      return Boolean(saved.rowCount);
    };
    if (!state.completed && !ticket.assignee_id && policy.route_group_id && (!ticket.group_id || ticket.group_id === policy.route_group_id)) {
      const assigned = (await client.query<{ id: string; name: string }>(`SELECT staff.id,staff.name FROM group_members member JOIN users staff ON staff.tenant_id=member.tenant_id AND staff.id=member.user_id
        LEFT JOIN automation_cursors cursor ON cursor.tenant_id=member.tenant_id AND cursor.group_id=member.group_id
        WHERE member.tenant_id=$1 AND member.group_id=$2 AND staff.active AND staff.role='agent'
        ORDER BY CASE WHEN cursor.last_user_id IS NULL OR staff.id>cursor.last_user_id THEN 0 ELSE 1 END,staff.id LIMIT 1`, [tenant, policy.route_group_id])).rows[0];
      if (assigned && await record('route', 'route', `Routed to active group member ${assigned.name}.`)) {
        await client.query('UPDATE tickets SET group_id=$1,assignee_id=$2 WHERE tenant_id=$3 AND id=$4', [policy.route_group_id, assigned.id, tenant, ticket.id]);
        await client.query(`INSERT INTO automation_cursors(tenant_id,group_id,last_user_id) VALUES($1,$2,$3) ON CONFLICT(tenant_id,group_id) DO UPDATE SET last_user_id=EXCLUDED.last_user_id`, [tenant, policy.route_group_id, assigned.id]);
        state = await refreshSlaInAutomation(client, tenant, ticket.id);
      }
    }
    let currentPolicy = (await client.query<PolicyRecord>('SELECT * FROM sla_policies WHERE tenant_id=$1 AND id=$2 AND enabled', [tenant, state.policy!.id])).rows[0];
    if (!currentPolicy) return applied;
    const levels = ['low', 'normal', 'high', 'urgent'];
    if (!state.completed && state.breaches.length && currentPolicy.escalation_priority && levels.indexOf(currentPolicy.escalation_priority) > levels.indexOf(ticket.priority)) {
      if (await record('escalation', 'escalation', `SLA breach raised priority to ${currentPolicy.escalation_priority}.`)) {
        await client.query('UPDATE tickets SET priority=$1 WHERE tenant_id=$2 AND id=$3', [currentPolicy.escalation_priority, tenant, ticket.id]);
        state = await refreshSlaInAutomation(client, tenant, ticket.id);
        currentPolicy = (await client.query<PolicyRecord>('SELECT * FROM sla_policies WHERE tenant_id=$1 AND id=$2 AND enabled', [tenant, state.policy!.id])).rows[0];
        if (!currentPolicy) return applied;
      }
    }
    const episode = (await client.query<{ id: string; occurred_at: Date; status: string }>(`SELECT id,occurred_at,status FROM
      (SELECT id,occurred_at,snapshot->>'status' status,lag(snapshot->>'status') OVER(ORDER BY id) previous FROM sla_events WHERE tenant_id=$1 AND ticket_id=$2) changes
      WHERE status IS DISTINCT FROM previous ORDER BY id DESC LIMIT 1`, [tenant, ticket.id])).rows[0];
    const now = (await client.query<{ time: Date }>('SELECT clock_timestamp() time')).rows[0].time.getTime();
    if (episode && ticket.status === 'pending_customer' && currentPolicy.followup_minutes && now - episode.occurred_at.getTime() >= currentPolicy.followup_minutes * 60000) await record(`followup:${episode.id}`, 'followup', 'Customer follow-up is due. Staff should review and send an appropriate public reply.');
    if (episode && ticket.status === 'resolved' && currentPolicy.closure_reminder_minutes && now - episode.occurred_at.getTime() >= currentPolicy.closure_reminder_minutes * 60000) await record(`closure:${episode.id}`, 'closure-reminder', 'Resolved conversation is due for closure review. Closing still follows the configured lifecycle window.');
    return applied;
  });
  return { processed: candidates.length, actions };
}
