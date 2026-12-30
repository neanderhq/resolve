import type { PoolClient } from 'pg';
import { staff, type Actor } from './auth.ts';
import { transaction } from './db.ts';
import { authorized, scope } from './resolve.ts';
import { ticketVisibility } from './collaboration.ts';
import { AppError } from './security.ts';
import { replaySla, type SlaEvent } from './sla-clock.ts';
import { csvDocument } from './csv.ts';
import { weekly, trendWeeks } from './weekly.ts';

type ReportTicket = { id: string; number: string; subject: string; status: string; assignee_id: string | null; assignee: string | null; created_at: Date; resolved_at: Date | null; first_response_at: Date | null };
type ReportEvent = SlaEvent & { id: string; ticket_id: string };
type Feedback = { invited: number; answered: number; rating_sum: number; positive: number };
export const reportSlaWorkLimit = 8192;
const historyBatchSize = 256;
const activeStatuses = ['new', 'open', 'pending_customer'];
const completedStatuses = ['resolved', 'closed'];
const reportScope = `t.tenant_id=$1 AND ${ticketVisibility('$2::text', '$3', '$4')} AND t.merged_into IS NULL AND t.archived_at IS NULL`;

export const reportDefinitions = [
  'Scope: current ticket access, current business, nonmerged and nonarchived tickets, all creation dates. Hidden tickets are removed before every aggregate.',
  'Backlog: new/open/pending_customer. Age is wall-clock time since creation at the report timestamp; buckets are <1 day, 1–<7, 7–<30 and 30+ days. Workload counts backlog by current assignee.',
  'First response: wall-clock minutes from creation to first explicitly marked human public staff reply. Denominator: tickets with such a reply; private notes and intake are excluded.',
  'Resolution: wall-clock minutes from creation to latest resolved_at for currently resolved/closed tickets. Denominator: completed tickets with a resolution timestamp. Reopened active tickets are excluded; not a per-cycle duration.',
  'Reopens: resolved/closed → new/open/pending_customer transitions in durable SLA event history; includes portal, bulk and inbound transitions. Historical transitions predating that history cannot be reconstructed.',
  'SLA: calculated now using preserved business-calendar events. Eligible denominator: scoped tickets with an applied policy. Response/resolution breaches are permanent; pending or incomplete targets are not called passes.',
  'Satisfaction: invitations and answers across all eligible cycles of scoped tickets. Response rate = answered/invited; mean = rating sum/answered; positive rate = ratings 4–5/answered. No answers gives no mean, not zero.',
  'Reports and exports support up to 10,000 visible tickets and limit SLA history work. Reports that exceed either limit are unavailable. CSV ticket pages contain at most 100 rows.',
];
function oversizedHistory() {
  return new AppError('This report exceeds the SLA history work limit. Ask your operator for a reviewed scoped reporting job.', 413);
}

async function readReport(client: PoolClient, user: Actor) {
  const tickets = (await client.query<ReportTicket>(`SELECT t.id,t.number,t.subject,t.status,t.created_at,t.resolved_at,t.assignee_id,u.name assignee,
    (SELECT min(m.created_at) FROM messages m WHERE m.tenant_id=t.tenant_id AND m.ticket_id=t.id AND m.human_response AND NOT m.private) first_response_at
    FROM tickets t LEFT JOIN users u ON u.tenant_id=t.tenant_id AND u.id=t.assignee_id
    WHERE ${reportScope} ORDER BY t.number,t.id LIMIT 10001`, scope(user))).rows;
  if (tickets.length > 10000) throw new AppError('This report exceeds 10,000 visible tickets. Ask your operator for a reviewed scoped reporting job.', 413);
  const ids = tickets.map(ticket => ticket.id);
  const feedback = (await client.query<Feedback>(`SELECT count(*)::int invited,count(answered_at)::int answered,COALESCE(sum(rating),0)::int rating_sum,count(*) FILTER(WHERE rating>=4)::int positive
    FROM satisfaction_invitations WHERE tenant_id=$1 AND ticket_id=ANY($2::uuid[])`, [user.tenant_id, ids])).rows[0];
  // One row for each day is enough for the weekly averages. One spare day covers a report that runs over midnight.
  const ratings = (await client.query<{ day: Date; total: number; count: number }>(`SELECT date_trunc('day',answered_at,'UTC') AS day,sum(rating)::int total,count(*)::int count
    FROM satisfaction_invitations WHERE tenant_id=$1 AND ticket_id=ANY($2::uuid[]) AND answered_at>=date_trunc('day',clock_timestamp(),'UTC')-$3*interval '1 day' GROUP BY 1`, [user.tenant_id, ids, trendWeeks * 7])).rows;
  const history = new Map<string, ReportEvent[]>();
  let remaining = reportSlaWorkLimit;
  let afterTicket = '00000000-0000-0000-0000-000000000000', afterEvent = '0';
  while (ids.length) {
    // Follow the tenant/ticket/id index and read one extra row only to detect exhaustion.
    const limit = Math.min(historyBatchSize, remaining + 1);
    const { rows } = await client.query<ReportEvent>(`SELECT ticket_id,id,occurred_at,snapshot,human_response FROM sla_events
      WHERE tenant_id=$1 AND ticket_id=ANY($2::uuid[]) AND (ticket_id,id)>($3::uuid,$4::bigint)
      ORDER BY ticket_id,id LIMIT $5`, [user.tenant_id, ids, afterTicket, afterEvent, limit]);
    remaining -= rows.length;
    if (remaining < 0) throw oversizedHistory();
    for (const event of rows) {
      const entries = history.get(event.ticket_id) ?? [];
      entries.push(event);
      history.set(event.ticket_id, entries);
    }
    if (rows.length < limit) break;
    afterTicket = rows[rows.length - 1].ticket_id;
    afterEvent = rows[rows.length - 1].id;
  }
  const at = (await client.query<{ at: Date }>('SELECT clock_timestamp() at')).rows[0].at;
  return { at, tickets, feedback, ratings, history, remaining };
}

function summarizeReport({ at, tickets, feedback, ratings, history, remaining }: Awaited<ReturnType<typeof readReport>>) {
  function run<T>(work: Generator<void, T>) {
    // The replay yields for each event and for calendar work, even on cache hits.
    let step = work.next();
    while (!step.done) {
      if (remaining === 0) throw oversizedHistory();
      remaining--;
      step = work.next();
    }
    return step.value;
  }
  const sla = { eligible: 0, response_breached: 0, resolution_breached: 0, response_completed: 0, resolution_completed: 0 };
  const reopens = new Map<string, number>();
  for (const [ticketId, events] of history) {
    const replay = replaySla(at.getTime());
    let replaying = true, previous = '', count = 0;
    for (const event of events) {
      const { status } = event.snapshot;
      if (completedStatuses.includes(previous) && activeStatuses.includes(status)) count++;
      previous = status;
      if (replaying) replaying = run(replay.apply(event));
    }
    reopens.set(ticketId, count);
    const state = run(replay.finish());
    if (!state.policy) continue;
    sla.eligible++;
    if (state.responseAt) sla.response_completed++;
    if (state.completed) sla.resolution_completed++;
    if (state.breaches.some(breach => breach.metric === 'response')) sla.response_breached++;
    if (state.breaches.some(breach => breach.metric === 'resolution')) sla.resolution_breached++;
  }
  const backlog = tickets.filter(ticket => activeStatuses.includes(ticket.status));
  const aging = [0, 0, 0, 0], workload = new Map<string, { id: string; assignee: string; count: number }>();
  for (const ticket of backlog) {
    const days = Math.max(0, at.getTime() - ticket.created_at.getTime()) / 86400000;
    aging[days < 1 ? 0 : days < 7 ? 1 : days < 30 ? 2 : 3]++;
    const key = ticket.assignee_id ?? 'unassigned', item = workload.get(key) ?? { id: key, assignee: ticket.assignee ?? 'Unassigned', count: 0 }; item.count++; workload.set(key, item);
  }
  const durations = (values: number[]) => ({ count: values.length, total_minutes: values.reduce((total, value) => total + value, 0), mean_minutes: values.length ? values.reduce((total, value) => total + value, 0) / values.length : null });
  // The number and its trend read the same tickets.
  const waits = (end: (ticket: ReportTicket) => Date | null) => tickets.flatMap(ticket => { const at = end(ticket); return at ? [{ at, count: 1, total: Math.max(0, at.getTime() - ticket.created_at.getTime()) / 60000 }] : []; });
  const responses = waits(ticket => ticket.first_response_at), resolutions = waits(ticket => completedStatuses.includes(ticket.status) ? ticket.resolved_at : null);
  const response = durations(responses.map(item => item.total)), resolution = durations(resolutions.map(item => item.total));
  const trends = { created: weekly(at, tickets.map(ticket => ({ at: ticket.created_at, count: 1, total: 0 }))), response: weekly(at, responses), resolution: weekly(at, resolutions), satisfaction: weekly(at, ratings.map(({ day, ...sums }) => ({ at: day, ...sums }))) };
  const reportTickets = tickets.map(ticket => ({ ...ticket, reopens: reopens.get(ticket.id) ?? 0 }));
  return { at, tickets: reportTickets, total: tickets.length, backlog: backlog.length, aging, workload: [...workload.values()], response, resolution, trends, reopens: reportTickets.reduce((total, ticket) => total + ticket.reopens, 0), sla, satisfaction: { ...feedback, mean: feedback.answered ? feedback.rating_sum / feedback.answered : null } };
}

async function reportSnapshot(session: string | undefined) {
  let user: Actor | undefined;
  try {
    const input = await transaction(async client => {
      user = await authorized(client, session);
      staff(user);
      return { user, report: await readReport(client, user) };
    });
    return { user: input.user, data: summarizeReport(input.report), error: null };
  } catch (error) {
    if (user && error instanceof AppError && error.status === 413) return { user, data: null, error };
    throw error;
  }
}
export async function reportData(session: string | undefined) {
  const { user, data, error } = await reportSnapshot(session);
  return error ? { user, oversized: error.message } : { user, oversized: null, ...data };
}
export async function auditEvent(client: PoolClient, user: Actor, kind: string, resource: string | null, detail: Record<string, unknown> = {}) {
  await client.query('INSERT INTO operation_events(tenant_id,actor_id,kind,resource_id,detail) VALUES($1,$2,$3,$4,$5)', [user.tenant_id, user.id, kind, resource, detail]);
}
export async function reportExport(session: string | undefined, pageInput: string, kind: 'tickets' | 'summary' = 'tickets') {
  if (!/^[1-9]\d{0,3}$/.test(pageInput)) throw new AppError('Invalid export page.');
  const { user, data, error } = await reportSnapshot(session);
  if (error) throw error;
  const page = Number(pageInput), pages = Math.max(1, Math.ceil(data.total / 100));
  if (page > pages) throw new AppError('Export page not found.', 404);
  const rows = data.tickets.slice((page - 1) * 100, page * 100);
  const body = kind === 'summary'
    ? summaryCsv(data)
    : csvDocument(['ticket_number', 'subject', 'status', 'assignee', 'created_at_utc', 'resolved_at_utc', 'first_human_response_at_utc', 'reopens'], rows.map(ticket => [ticket.number, ticket.subject, ticket.status, ticket.assignee, ticket.created_at.toISOString(), ticket.resolved_at?.toISOString(), ticket.first_response_at?.toISOString(), ticket.reopens]));

  // The snapshot and its calculation are finished. Recheck access before recording the export.
  await transaction(async client => {
    const current = await authorized(client, session);
    staff(current);
    const { rows: [access] } = await client.query<{ visible: number }>(`SELECT count(*)::int visible FROM tickets t
      WHERE ${reportScope} AND t.id=ANY($5::uuid[])`, [...scope(current), data.tickets.map(ticket => ticket.id)]);
    if (current.tenant_id !== user.tenant_id || current.id !== user.id || access.visible !== data.total) {
      throw new AppError('Report access changed during export. Please try again.', 409);
    }
    await auditEvent(client, current, 'report-export', null, { kind, page, rows: rows.length, total: data.total });
  });
  return body;
}

function summaryCsv(data: ReturnType<typeof summarizeReport>) {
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
