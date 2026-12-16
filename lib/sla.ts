import { randomUUID } from 'node:crypto';
import { setImmediate, setTimeout } from 'node:timers/promises';
import type { PoolClient } from 'pg';
import { afterCommit, database, transaction } from './db.ts';
import { AppError, choice, text, uuid } from './security.ts';
import { expectedVersion } from './lifecycle.ts';
import { validateCalendar, type Calendar } from './sla-calendar.ts';
import { replaySla, type calculateSla, type SlaEvent, type SlaPolicy } from './sla-clock.ts';

export type PolicyRecord = SlaPolicy & { priority: string; tier: string; group_id: string | null; enabled: boolean; version: number; route_group_id: string | null; escalation_priority: string | null; followup_minutes: number | null; closure_reminder_minutes: number | null };

type SlaState = ReturnType<typeof calculateSla>;
type StoredSla = (SlaState & { checkpoint: { deferred: boolean; eventId: string | null } }) |
  { checkpoint: { deferred: true; eventId: null } };
type TicketKey = [tenant: string, ticket: string];
type DeferredSla = { state: StoredSla; calculated_at: Date; event_id: string | null; time: Date };
const slaRequestWorkLimit = 2048;
const replayBatchSize = 32;
let replayRunning = false;
let replayRequested = false;
const exhausted = Symbol('SLA work budget exhausted');
const historyHead = 'SELECT id FROM sla_events WHERE tenant_id=$1 AND ticket_id=$2 ORDER BY id DESC LIMIT 1';

async function readDeferredSla(client: PoolClient, key: TicketKey) {
  return (await client.query<DeferredSla>(`SELECT state,calculated_at,(${historyHead}) AS event_id,clock_timestamp() AS time
    FROM ticket_sla WHERE tenant_id=$1 AND ticket_id=$2 AND state->'checkpoint'->>'deferred'='true'`, key)).rows[0];
}

function deferredSnapshot({ state, calculated_at, event_id }: DeferredSla) {
  if (!('policy' in state)) return null;
  const { checkpoint, ...snapshot } = state;
  return checkpoint.eventId === event_id ? { ...snapshot, asOf: calculated_at.toISOString() } : null;
}

function needsDeferredRefresh(snapshot: NonNullable<ReturnType<typeof deferredSnapshot>>, time: number) {
  if (!snapshot.policy || snapshot.paused || snapshot.completed) return false;
  const checkedAt = Date.parse(snapshot.asOf);
  return (['response', 'resolution'] as const).some(metric => {
    if (metric === 'response' && snapshot.responseAt) return false;
    if (snapshot.breaches.some(breach => breach.metric === metric)) return false;
    const deadline = metric === 'response' ? snapshot.responseDue : snapshot.resolutionDue;
    const due = deadline ? Date.parse(deadline) : null;
    if (due !== null && checkedAt < due) return time >= due;
    // A clock can still be at its target when the calendar is closed.
    return time - checkedAt >= 60_000 && (due === null || time >= due);
  });
}

type Queryable = Pick<PoolClient, 'query'>;

async function readSlaHead(client: Queryable, key: TicketKey) {
  const { event_id, time } = (await client.query<{ event_id: string | null; time: Date }>(
    `SELECT (${historyHead}) AS event_id,clock_timestamp() AS time`, key)).rows[0];
  return { eventId: event_id, time: time.getTime() };
}

async function computeSla(client: Queryable, key: TicketKey, eventId: string | null, time: number, background: boolean) {
  const replay = replaySla(time);
  // One unit for the history head, then charge rows loaded, events replayed,
  // calendar setup, and every two-day span visited, including cache hits.
  let remaining = slaRequestWorkLimit - 1;
  let deferred = false;
  async function nextSlice() {
    if (!background) throw exhausted;
    deferred = true;
    await setImmediate();
    remaining = slaRequestWorkLimit;
  }
  async function run<T>(work: Generator<void, T>) {
    for (let step = work.next(); ; step = work.next()) {
      if (step.done) return step.value;
      if (remaining === 0) await nextSlice();
      remaining--;
    }
  }

  let after = '0';
  while (eventId && after !== eventId) {
    if (remaining === 0) await nextSlice();
    const { rows } = await client.query<SlaEvent & { id: string }>(`SELECT id,occurred_at,snapshot,human_response FROM sla_events
      WHERE tenant_id=$1 AND ticket_id=$2 AND id>$3 AND id<=$4 ORDER BY id LIMIT $5`, [...key, after, eventId, Math.min(remaining, 128)]);
    remaining -= rows.length;
    let finished = rows.length === 0;
    for (const event of rows) {
      after = event.id;
      if (!await run(replay.apply(event))) {
        finished = true;
        break;
      }
    }
    if (finished) break;
  }
  const state = await run(replay.finish());
  return { state, deferred };
}

export async function calculateBackgroundSla(tenant: string, ticket: string) {
  const key: TicketKey = [tenant, ticket];
  const db = database();
  const { eventId, time } = await readSlaHead(db, key);
  return { eventId, time, ...await computeSla(db, key, eventId, time, true) };
}

type Calculation = Awaited<ReturnType<typeof calculateBackgroundSla>>;

// The caller holds the ticket lock when checking the head and writing the result.
export async function slaHeadMatches(client: PoolClient, tenant: string, ticket: string, eventId: string | null) {
  const head = (await client.query<{ id: string }>(historyHead, [tenant, ticket])).rows[0]?.id ?? null;
  return head === eventId;
}

export async function persistSla(client: PoolClient, tenant: string, ticket: string, { eventId, time, state, deferred }: Calculation, background = false) {
  const saved = await client.query(`INSERT INTO ticket_sla(tenant_id,ticket_id,calculated_at,state) VALUES($1,$2,$3,$4)
    ON CONFLICT(tenant_id,ticket_id) DO UPDATE SET calculated_at=EXCLUDED.calculated_at,state=EXCLUDED.state
    WHERE NOT $5::boolean OR ticket_sla.calculated_at<=EXCLUDED.calculated_at
      OR (ticket_sla.state->'checkpoint'->>'eventId') IS DISTINCT FROM (EXCLUDED.state->'checkpoint'->>'eventId')`,
  [tenant, ticket, new Date(time), { ...state, checkpoint: { deferred, eventId } }, background]);
  if (!saved.rowCount) return;
  for (const breach of state.breaches) await client.query(`INSERT INTO sla_breaches(tenant_id,ticket_id,metric,breached_at,policy_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [tenant, ticket, breach.metric, breach.breached_at, breach.policy_id]);
}

function wakeDeferredSla() {
  replayRequested = true;
  if (replayRunning) return;
  replayRunning = true;
  void drainDeferredSla();
}

async function replayPendingTicket(tenant: string, ticket: string) {
  const result = await calculateBackgroundSla(tenant, ticket);
  return transaction(async client => {
    const locked = await client.query('SELECT id FROM tickets WHERE tenant_id=$1 AND id=$2 FOR UPDATE', [tenant, ticket]);
    if (!locked.rowCount) return true;
    if (!await slaHeadMatches(client, tenant, ticket, result.eventId)) return false;
    const pending = await client.query('SELECT 1 FROM ticket_sla WHERE tenant_id=$1 AND ticket_id=$2 AND replay_pending', [tenant, ticket]);
    if (pending.rowCount) {
      await persistSla(client, tenant, ticket, result, true);
      await client.query('UPDATE ticket_sla SET replay_pending=false WHERE tenant_id=$1 AND ticket_id=$2', [tenant, ticket]);
    }
    return true;
  });
}

async function drainDeferredSla() {
  do {
    replayRequested = false;
    let last: TicketKey | [null, null] = [null, null];
    let retry = false;
    try {
      for (;;) {
        const { rows } = await database().query<{ tenant_id: string; ticket_id: string }>(`SELECT tenant_id,ticket_id FROM ticket_sla
          WHERE replay_pending AND ($1::uuid IS NULL OR (tenant_id,ticket_id)>($1,$2::uuid))
          ORDER BY tenant_id,ticket_id LIMIT $3`, [...last, replayBatchSize]);
        if (!rows.length) break;
        for (const { tenant_id, ticket_id } of rows) {
          last = [tenant_id, ticket_id];
          try {
            await setImmediate();
            if (!await replayPendingTicket(tenant_id, ticket_id)) retry = true;
          } catch {
            retry = true;
            console.error('Resolve could not finish a deferred SLA calculation.');
          }
        }
      }
    } catch {
      retry = true;
      console.error('Resolve could not load pending SLA calculations.');
    }
    if (retry) {
      // Give the rest of the batch a turn before retrying an error or newer head.
      replayRequested = true;
      await setTimeout(1000, undefined, { ref: false });
    }
    // Repeat if a commit arrived after this sweep passed its ticket key.
  } while (replayRequested);
  replayRunning = false;
}

export async function refreshSla(client: PoolClient, tenant: string, ticket: string, now?: number): Promise<(SlaState & { asOf?: string }) | null> {
  const key: TicketKey = [tenant, ticket];
  const reuse = async (cached: DeferredSla) => {
    const snapshot = deferredSnapshot(cached);
    if (!snapshot || needsDeferredRefresh(snapshot, now ?? cached.time.getTime())) {
      await client.query('UPDATE ticket_sla SET replay_pending=true WHERE tenant_id=$1 AND ticket_id=$2 AND NOT replay_pending', key);
      afterCommit(client, wakeDeferredSla);
    }
    return snapshot;
  };
  const cached = await readDeferredSla(client, key);
  if (cached) return reuse(cached);
  await client.query('SELECT id FROM tickets WHERE tenant_id=$1 AND id=$2 FOR UPDATE', key);
  const lockedCache = await readDeferredSla(client, key);
  if (lockedCache) return reuse(lockedCache);

  const head = await readSlaHead(client, key);
  const time = now ?? head.time;
  try {
    const result = await computeSla(client, key, head.eventId, time, false);
    await persistSla(client, tenant, ticket, { ...result, eventId: head.eventId, time });
    return result.state;
  } catch (error) {
    if (error !== exhausted) throw error;
    // Retain the last exact snapshot while recording the need for a replay.
    await client.query(`INSERT INTO ticket_sla(tenant_id,ticket_id,calculated_at,state,replay_pending)
      VALUES($1,$2,$3,'{"checkpoint":{"deferred":true,"eventId":null}}',true)
      ON CONFLICT(tenant_id,ticket_id) DO UPDATE SET replay_pending=true,state=ticket_sla.state ||
        jsonb_build_object('checkpoint',COALESCE(ticket_sla.state->'checkpoint','{}'::jsonb) || '{"deferred":true}'::jsonb)`, [...key, new Date(time)]);
    afterCommit(client, wakeDeferredSla);
    return null;
  }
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
