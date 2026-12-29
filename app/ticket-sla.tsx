import type { ReactNode } from 'react';
import Link from 'next/link';
import { Notice, Properties, SectionHeading } from '@/components/ui/display';
import type { ticketData } from '../lib/resolve.ts';
import { DateLabel } from './ui';

const minutes = (milliseconds: number) => (milliseconds / 60000).toFixed(1);
function Target({ name, elapsed, limit, breached }: { name: string; elapsed: number; limit: number; breached: boolean }) {
  return <div className="grid gap-1.5"><p>{`${name}: ${minutes(elapsed)} / ${limit} business minutes`}</p>
    <div aria-hidden="true" data-progress-track="" className="h-1.5 overflow-hidden rounded-full bg-muted"><div data-progress-fill={breached ? 'critical' : 'neutral'} className="h-full rounded-full" style={{ width: `${Math.min(100, elapsed / 60000 / limit * 100)}%` }} /></div></div>;
}

export function TicketSla({ state, admin, tier, tierName }: { state: Awaited<ReturnType<typeof ticketData>>['sla']; admin: boolean; tier: ReactNode; tierName?: string }) {
  const breached = (metric: string) => Boolean(state?.breaches.some(breach => breach.metric === metric));
  const dates: [string, ReactNode][] = [];
  if (tierName !== undefined) dates.push(['Support tier', <span key="tier" className="flex justify-between gap-3">{tierName || <span className="text-muted-foreground">Not set</span>}{tier}</span>]);
  if (state?.policy) {
    if (state.responseAt) dates.push(['First replied', <DateLabel key="replied" date={new Date(state.responseAt)} />]);
    else if (state.responseDue) dates.push(['Response due', <DateLabel key="response" date={new Date(state.responseDue)} />]);
    if (state.resolutionDue) dates.push(['Resolution due', <DateLabel key="resolution" date={new Date(state.resolutionDue)} />]);
  }
  return <section className="grid gap-3 px-6 py-5" aria-label="Service targets"><SectionHeading title="Service targets">{admin && <Link data-text-link="" href="/manage/sla">Policies</Link>}</SectionHeading>
    {!state ? <p className="text-muted-foreground">Service targets are still being calculated.</p> : state.policy ? <>
      <div><p>{state.policy.name && `${state.policy.name} · `}{state.policy.timezone}</p>
        <p className="text-xs text-muted-foreground">{state.paused ? 'Paused — waiting for customer' : state.completed ? 'Stopped — completed or merged' : 'Running in business hours'}</p></div>
      <Target name="First human response" elapsed={state.responseElapsed} limit={state.policy.response_minutes} breached={breached('response')} />
      <Target name="Resolution" elapsed={state.resolutionElapsed} limit={state.policy.resolution_minutes} breached={breached('resolution')} />
      {!state.paused && !state.completed && (!state.resolutionDue || (!state.responseAt && !state.responseDue)) && <Notice>A deadline is beyond the ten-year forecast. Elapsed time and breaches still track.</Notice>}
      {state.breaches.map(breach => <Notice tone="critical" key={breach.metric}>{breach.metric === 'response' ? 'Response' : 'Resolution'} breached at <DateLabel date={new Date(breach.breached_at)} />.</Notice>)}
    </> : <p className="text-muted-foreground">No matching SLA policy yet.</p>}
    {dates.length > 0 && <Properties items={dates} />}
    <p className="text-xs text-muted-foreground">{state?.asOf ? <>Calculated <DateLabel date={new Date(state.asOf)} />. </> : state && 'Refresh to update elapsed time. '}Automatic receipts and private notes never count as a response.</p>
  </section>;
}
