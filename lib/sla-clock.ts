import { setImmediate } from 'node:timers/promises';
import { businessDeadlineWork, businessMillisecondsWork, finishCalendarWork, type Calendar } from './sla-calendar.ts';

export type SlaPolicy = Calendar & { id: string; name: string; response_minutes: number; resolution_minutes: number };
export type SlaEvent = { occurred_at: Date; snapshot: { status: string; merged: boolean; policy: SlaPolicy | null; prior_response_at?: string | null }; human_response: boolean };
export type SlaBreach = { metric: 'response' | 'resolution'; breached_at: string; policy_id: string };

function* replaySla(events: SlaEvent[], now: number) {
  let policy: SlaPolicy | null = null;
  let status = 'new', merged = false, cursor = events[0]?.occurred_at.getTime() ?? now;
  let responseElapsed = 0, resolutionElapsed = 0;
  let responseAt: string | null = null;
  const breaches: SlaBreach[] = [];
  const paused = () => status === 'pending_customer';
  const completed = () => merged || ['resolved', 'closed'].includes(status);
  function* advance(end: number) {
    if (policy && !paused() && !completed()) {
      const elapsed = yield* businessMillisecondsWork(policy, cursor, end);
      for (const metric of ['response', 'resolution'] as const) {
        if (metric === 'response' && responseAt) continue;
        const spent = metric === 'response' ? responseElapsed : resolutionElapsed;
        const budget = policy[`${metric}_minutes`] * 60000;
        if (spent + elapsed > budget && !breaches.some(breach => breach.metric === metric)) {
          const deadline = yield* businessDeadlineWork(policy, cursor, Math.max(0, budget - spent));
          if (deadline) breaches.push({ metric, breached_at: deadline, policy_id: policy.id });
        }
      }
      if (!responseAt) responseElapsed += elapsed;
      resolutionElapsed += elapsed;
    }
    cursor = end;
  }
  for (const event of events) {
    const time = event.occurred_at.getTime();
    if (time > now) break;
    yield* advance(Math.max(cursor, time));
    policy = event.snapshot.policy || policy;
    status = event.snapshot.status; merged = event.snapshot.merged;
    if (event.snapshot.prior_response_at && !responseAt) responseAt = new Date(event.snapshot.prior_response_at).toISOString();
    if (event.human_response && !responseAt) responseAt = new Date(time).toISOString();
    yield* advance(cursor);
    yield;
  }
  yield* advance(Math.max(cursor, now));
  function* deadline(metric: 'response' | 'resolution', elapsed: number) {
    if (!policy || paused() || completed() || (metric === 'response' && responseAt)) return null;
    return breaches.find(breach => breach.metric === metric)?.breached_at ?? (yield* businessDeadlineWork(policy, now, policy[`${metric}_minutes`] * 60000 - elapsed));
  }
  return { policy, trackedSince: events[0]?.occurred_at.toISOString() ?? null, responseElapsed, resolutionElapsed, responseAt, paused: paused(), completed: completed(), responseDue: yield* deadline('response', responseElapsed), resolutionDue: yield* deadline('resolution', resolutionElapsed), breaches };
}

export function calculateSla(events: SlaEvent[], now: number) {
  return finishCalendarWork(replaySla(events, now));
}

export async function calculateSlaInBatches(events: SlaEvent[], now: number) {
  const work = replaySla(events, now);
  // Yield between batches of calendar days and history events.
  for (let steps = 1; ; steps++) {
    const step = work.next();
    if (step.done) return step.value;
    if (steps % 128 === 0) await setImmediate();
  }
}
