import type { PoolClient } from 'pg';
import { staff, type Actor } from './auth.ts';
import { transaction } from './db.ts';
import { authorized, scope, visibility } from './resolve.ts';
import { AppError } from './security.ts';
import { calculateSla, type SlaEvent } from './sla-clock.ts';
import { csvDocument } from './csv.ts';

type ReportTicket = { id: string; number: string; subject: string; status: string; assignee_id: string | null; assignee: string | null; created_at: Date; resolved_at: Date | null; first_response_at: Date | null; reopens: number };
type Feedback = { invited: number; answered: number; rating_sum: number; positive: number };
type RatingFilters = { from?: string | string[]; through?: string | string[]; ratingsPage?: string | string[] };
type LowRating = { ticket_id: string; number: string; rating: number; answered_at: Date; cycle: number };
const ratingsPageSize = 50;
export const reportDefinitions = [
  'Scope: current ticket access, current business, nonmerged and nonarchived tickets, all creation dates. Hidden tickets are removed before every aggregate.',
  'Backlog: new/open/pending_customer. Age is wall-clock time since creation at the report timestamp; buckets are <1 day, 1–<7, 7–<30 and 30+ days. Workload counts backlog by current assignee.',
  'First response: wall-clock minutes from creation to first explicitly marked human public staff reply. Denominator: tickets with such a reply; private notes and intake are excluded.',
  'Resolution: wall-clock minutes from creation to latest resolved_at for currently resolved/closed tickets. Denominator: completed tickets with a resolution timestamp. Reopened active tickets are excluded; not a per-cycle duration.',
  'Reopens: resolved/closed → new/open/pending_customer transitions in durable SLA event history; includes portal, bulk and inbound transitions. Historical transitions predating that history cannot be reconstructed.',
  'SLA: calculated now using preserved business-calendar events. Eligible denominator: scoped tickets with an applied policy. Response/resolution breaches are permanent; pending or incomplete targets are not called passes.',
  'Satisfaction: invitations and answers across all eligible cycles of scoped tickets. Response rate = answered/invited; mean = rating sum/answered; positive rate = ratings 4–5/answered. No answers gives no mean, not zero.',
  'Operational bound: at most 10,000 visible tickets per report/export snapshot; larger reports fail explicitly instead of silently truncating. CSV ticket pages contain at most 100 rows.',
];
async function reportSnapshot(client: PoolClient, user: Actor) {
  staff(user);
  const tickets = (await client.query<ReportTicket>(`WITH scoped AS MATERIALIZED (
    SELECT t.* FROM tickets t WHERE t.tenant_id=$1 AND ${visibility} AND t.merged_into IS NULL AND t.archived_at IS NULL
  ) SELECT t.id,t.number,t.subject,t.status,t.created_at,t.resolved_at,t.assignee_id,u.name assignee,
    (SELECT min(m.created_at) FROM messages m WHERE m.tenant_id=t.tenant_id AND m.ticket_id=t.id AND m.human_response AND NOT m.private) first_response_at,
    (SELECT count(*)::int FROM (SELECT snapshot->>'status' status,lag(snapshot->>'status') OVER(ORDER BY id) previous FROM sla_events WHERE tenant_id=t.tenant_id AND ticket_id=t.id) changes
      WHERE previous IN ('resolved','closed') AND status IN ('new','open','pending_customer')) reopens
    FROM scoped t LEFT JOIN users u ON u.tenant_id=t.tenant_id AND u.id=t.assignee_id ORDER BY t.number,t.id LIMIT 10001`, scope(user))).rows;
  if (tickets.length > 10000) throw new AppError('This report exceeds 10,000 visible tickets. Ask your operator for a reviewed scoped reporting job.', 413);
  const ids = tickets.map(ticket => ticket.id);
  const feedback = (await client.query<Feedback>(`SELECT count(*)::int invited,count(answered_at)::int answered,COALESCE(sum(rating),0)::int rating_sum,count(*) FILTER(WHERE rating>=4)::int positive
    FROM satisfaction_invitations WHERE tenant_id=$1 AND ticket_id=ANY($2::uuid[])`, [user.tenant_id, ids])).rows[0];
  const events = (await client.query<SlaEvent & { ticket_id: string }>('SELECT ticket_id,occurred_at,snapshot,human_response FROM sla_events WHERE tenant_id=$1 AND ticket_id=ANY($2::uuid[]) ORDER BY id', [user.tenant_id, ids])).rows;
  const history = new Map<string, SlaEvent[]>();
  for (const event of events) { const entries = history.get(event.ticket_id) ?? []; entries.push(event); history.set(event.ticket_id, entries); }
  const at = (await client.query<{ at: Date }>('SELECT clock_timestamp() at')).rows[0].at;
  const sla = { eligible: 0, response_breached: 0, resolution_breached: 0, response_completed: 0, resolution_completed: 0 };
  for (const ticket of tickets) {
    const state = calculateSla(history.get(ticket.id) ?? [], at.getTime());
    if (!state.policy) continue;
    sla.eligible++;
    if (state.responseAt) sla.response_completed++;
    if (state.completed) sla.resolution_completed++;
    if (state.breaches.some(breach => breach.metric === 'response')) sla.response_breached++;
    if (state.breaches.some(breach => breach.metric === 'resolution')) sla.resolution_breached++;
  }
  const backlog = tickets.filter(ticket => ['new', 'open', 'pending_customer'].includes(ticket.status));
  const aging = [0, 0, 0, 0], workload = new Map<string, { id: string; assignee: string; count: number }>();
  for (const ticket of backlog) {
    const days = Math.max(0, at.getTime() - ticket.created_at.getTime()) / 86400000;
    aging[days < 1 ? 0 : days < 7 ? 1 : days < 30 ? 2 : 3]++;
    const key = ticket.assignee_id ?? 'unassigned', item = workload.get(key) ?? { id: key, assignee: ticket.assignee ?? 'Unassigned', count: 0 }; item.count++; workload.set(key, item);
  }
  const durations = (values: number[]) => ({ count: values.length, total_minutes: values.reduce((total, value) => total + value, 0), mean_minutes: values.length ? values.reduce((total, value) => total + value, 0) / values.length : null });
  const response = durations(tickets.filter(ticket => ticket.first_response_at).map(ticket => Math.max(0, ticket.first_response_at!.getTime() - ticket.created_at.getTime()) / 60000));
  const resolution = durations(tickets.filter(ticket => ['resolved', 'closed'].includes(ticket.status) && ticket.resolved_at).map(ticket => Math.max(0, ticket.resolved_at!.getTime() - ticket.created_at.getTime()) / 60000));
  return { at, tickets, total: tickets.length, backlog: backlog.length, aging, workload: [...workload.values()], response, resolution, reopens: tickets.reduce((total, ticket) => total + ticket.reopens, 0), sla, satisfaction: { ...feedback, mean: feedback.answered ? feedback.rating_sum / feedback.answered : null } };
}
function responseDate(value: RatingFilters['from']) {
  if (value === undefined || value === '') return '';
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000') ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    throw new AppError('Use valid response dates.');
  }
  return value;
}

async function lowRatings(client: PoolClient, user: Actor, tickets: ReportTicket[], filters: RatingFilters) {
  const from = responseDate(filters.from), through = responseDate(filters.through);
  const pageInput = filters.ratingsPage ?? '1';
  if (typeof pageInput !== 'string' || !/^[1-9]\d{0,7}$/.test(pageInput)) throw new AppError('Invalid ratings page.');
  const page = Number(pageInput);
  if (from && through && from > through) {
    return { from, through, page, hasNext: false, rows: [], rangeError: 'The start date must be on or before the end date.' };
  }
  const rows = (await client.query<LowRating>(`SELECT t.id ticket_id,t.number,s.rating,s.answered_at,s.cycle
    FROM satisfaction_invitations s JOIN tickets t ON t.tenant_id=s.tenant_id AND t.id=s.ticket_id
    WHERE s.tenant_id=$1 AND s.ticket_id=ANY($2::uuid[]) AND s.rating BETWEEN 1 AND 2 AND s.answered_at IS NOT NULL
      AND ($3::date IS NULL OR s.answered_at >= ($3::date::timestamp AT TIME ZONE 'UTC'))
      AND ($4::date IS NULL OR s.answered_at < (($4::date + 1)::timestamp AT TIME ZONE 'UTC'))
    ORDER BY s.answered_at DESC,s.ticket_id,s.cycle LIMIT $5 OFFSET $6`,
  [user.tenant_id, tickets.map(ticket => ticket.id), from || null, through || null, ratingsPageSize + 1, (page - 1) * ratingsPageSize])).rows;
  return { from, through, page, hasNext: rows.length > ratingsPageSize, rows: rows.slice(0, ratingsPageSize), rangeError: null };
}

export async function reportData(session: string | undefined, filters: RatingFilters = {}) {
  return transaction(async client => {
    const user = await authorized(client, session);
    const snapshot = await reportSnapshot(client, user);
    const ratings = user.role === 'admin' || user.role === 'manager' ? await lowRatings(client, user, snapshot.tickets, filters) : null;
    return { user, ...snapshot, lowRatings: ratings };
  });
}
export async function auditEvent(client: PoolClient, user: Actor, kind: string, resource: string | null, detail: Record<string, unknown> = {}) {
  await client.query('INSERT INTO operation_events(tenant_id,actor_id,kind,resource_id,detail) VALUES($1,$2,$3,$4,$5)', [user.tenant_id, user.id, kind, resource, detail]);
}
export async function reportExport(session: string | undefined, pageInput: string, kind: 'tickets' | 'summary' = 'tickets') {
  if (!/^[1-9]\d{0,3}$/.test(pageInput)) throw new AppError('Invalid export page.');
  return transaction(async client => {
    const user = await authorized(client, session, true), data = await reportSnapshot(client, user);
    const page = Number(pageInput), pages = Math.max(1, Math.ceil(data.total / 100));
    if (page > pages) throw new AppError('Export page not found.', 404);
    const rows = data.tickets.slice((page - 1) * 100, page * 100);
    await auditEvent(client, user, 'report-export', null, { kind, page, rows: rows.length, total: data.total });
    if (kind === 'summary') {
      const metrics: unknown[][] = [
        ['visible_tickets', data.total, data.total], ['backlog', data.backlog, data.total], ['reopen_transitions', data.reopens, data.total],
        ['response_mean_wall_minutes', data.response.mean_minutes, data.response.count], ['resolution_mean_wall_minutes', data.resolution.mean_minutes, data.resolution.count],
        ['sla_eligible', data.sla.eligible, data.total], ['sla_response_breached', data.sla.response_breached, data.sla.eligible], ['sla_resolution_breached', data.sla.resolution_breached, data.sla.eligible],
        ['sla_response_completed', data.sla.response_completed, data.sla.eligible], ['sla_resolution_completed', data.sla.resolution_completed, data.sla.eligible],
        ['satisfaction_answered', data.satisfaction.answered, data.satisfaction.invited], ['satisfaction_rating_mean', data.satisfaction.mean, data.satisfaction.answered], ['satisfaction_positive', data.satisfaction.positive, data.satisfaction.answered],
        ...data.aging.map((count, index) => [`aging_bucket_${index}`, count, data.backlog]), ...data.workload.map(item => [`workload_${item.id}`, item.count, data.backlog]),
      ];
      return csvDocument(['resolve_metric', 'value', 'denominator', 'snapshot_utc'], metrics.map(row => [...row, data.at.toISOString()]));
    }
    return csvDocument(['ticket_number', 'subject', 'status', 'assignee', 'created_at_utc', 'resolved_at_utc', 'first_human_response_at_utc', 'reopens'], rows.map(ticket => [ticket.number, ticket.subject, ticket.status, ticket.assignee, ticket.created_at.toISOString(), ticket.resolved_at?.toISOString(), ticket.first_response_at?.toISOString(), ticket.reopens]));
  });
}
