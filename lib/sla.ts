import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { AppError, choice, text, uuid } from './security.ts';
import { expectedVersion } from './lifecycle.ts';
import { validateCalendar, type Calendar } from './sla-calendar.ts';
import { calculateSlaInBatches, type SlaEvent, type SlaPolicy } from './sla-clock.ts';

export type PolicyRecord = SlaPolicy & { priority: string; tier: string; group_id: string | null; enabled: boolean; version: number; route_group_id: string | null; escalation_priority: string | null; followup_minutes: number | null; closure_reminder_minutes: number | null };

export async function refreshSla(client: PoolClient, tenant: string, ticket: string, now?: number) {
  await client.query('SELECT id FROM tickets WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [tenant, ticket]);
  const time = now ?? (await client.query<{ time: Date }>('SELECT clock_timestamp() AS time')).rows[0].time.getTime();
  const events = (await client.query<SlaEvent>('SELECT occurred_at,snapshot,human_response FROM sla_events WHERE tenant_id=$1 AND ticket_id=$2 ORDER BY id', [tenant, ticket])).rows;
  const state = await calculateSlaInBatches(events, time);
  await client.query(`INSERT INTO ticket_sla(tenant_id,ticket_id,calculated_at,state) VALUES($1,$2,$3,$4)
    ON CONFLICT(tenant_id,ticket_id) DO UPDATE SET calculated_at=EXCLUDED.calculated_at,state=EXCLUDED.state`, [tenant, ticket, new Date(time), state]);
  for (const breach of state.breaches) await client.query(`INSERT INTO sla_breaches(tenant_id,ticket_id,metric,breached_at,policy_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [tenant, ticket, breach.metric, breach.breached_at, breach.policy_id]);
  return state;
}

export async function saveSlaPolicy(client: PoolClient, tenant: string, input: Record<string, unknown>) {
  let calendar: Calendar;
  try { calendar = validateCalendar({ timezone: text(input.timezone, 'Time zone', 100), weekly: JSON.parse(String(input.weekly)), holidays: JSON.parse(String(input.holidays || '[]')) }); }
  catch (error) { if (error instanceof AppError) throw error; throw new AppError('Enter valid business-hours and holiday JSON.'); }
  const minutes = (value: unknown) => {
    if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > 525600) throw new AppError('Targets must be 1–525600 business minutes.');
    return Number(value);
  };
  const id = input.id ? uuid(input.id) : randomUUID();
  if (input.id) {
    const existing = (await client.query('SELECT version FROM sla_policies WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [tenant, id])).rows[0];
    if (!existing) throw new AppError('SLA policy not found.', 404);
    expectedVersion(input.version, existing.version);
  }
  const group = input.group_id ? uuid(input.group_id) : null;
  if (group && !(await client.query('SELECT id FROM groups WHERE tenant_id=$1 AND id=$2', [tenant, group])).rowCount) throw new AppError('Group not found in this business.', 404);
  await client.query(`INSERT INTO sla_policies(id,tenant_id,name,priority,tier,group_id,response_minutes,resolution_minutes,timezone,weekly,holidays,enabled)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
    ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name,priority=EXCLUDED.priority,tier=EXCLUDED.tier,group_id=EXCLUDED.group_id,
      response_minutes=EXCLUDED.response_minutes,resolution_minutes=EXCLUDED.resolution_minutes,timezone=EXCLUDED.timezone,
      weekly=EXCLUDED.weekly,holidays=EXCLUDED.holidays,enabled=EXCLUDED.enabled,version=sla_policies.version+1`,
  [id, tenant, text(input.name, 'Policy name', 100), choice(input.priority, ['*', 'low', 'normal', 'high', 'urgent']), text(input.tier ?? '', 'Tier', 80, 0), group, minutes(input.response_minutes), minutes(input.resolution_minutes), calendar.timezone, JSON.stringify(calendar.weekly), JSON.stringify(calendar.holidays), choice(input.enabled ?? 'yes', ['yes', 'no']) === 'yes']);
  const routeGroup = input.route_group_id ? uuid(input.route_group_id) : null;
  if (routeGroup && !(await client.query('SELECT id FROM groups WHERE tenant_id=$1 AND id=$2', [tenant, routeGroup])).rowCount) throw new AppError('Routing group not found in this business.', 404);
  await client.query(`UPDATE sla_policies SET route_group_id=$1,escalation_priority=$2,followup_minutes=$3,closure_reminder_minutes=$4 WHERE tenant_id=$5 AND id=$6`, [routeGroup, input.escalation_priority ? choice(input.escalation_priority, ['low', 'normal', 'high', 'urgent']) : null, input.followup_minutes ? minutes(input.followup_minutes) : null, input.closure_reminder_minutes ? minutes(input.closure_reminder_minutes) : null, tenant, id]);
  await client.query('SELECT id FROM tickets WHERE tenant_id=$1 ORDER BY id FOR UPDATE', [tenant]);
  await client.query('INSERT INTO sla_events(tenant_id,ticket_id,snapshot) SELECT tenant_id,id,sla_snapshot(tickets) FROM tickets WHERE tenant_id=$1 ORDER BY id', [tenant]);
  return id;
}
