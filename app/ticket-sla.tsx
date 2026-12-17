import Link from 'next/link';
import type { ticketData } from '../lib/resolve.ts';

export function TicketSla({ state, admin }: { state: Awaited<ReturnType<typeof ticketData>>['sla']; admin: boolean }) {
  return <section className="panel" aria-label="Service targets"><h2>Service targets</h2>
    {state?.asOf && <p>Calculated at <time dateTime={state.asOf}>{state.asOf}</time>.</p>}
    {!state ? <p>Service targets are still being calculated.</p> : state.policy ? <>
      <p>{state.policy.name && `${state.policy.name} · `}{state.policy.timezone}</p>
      <p>{state.paused ? 'Paused — waiting for customer' : state.completed ? 'Stopped — completed or merged' : 'Running in business hours'}</p>
      <p>First human response: {(state.responseElapsed / 60000).toFixed(1)} / {state.policy.response_minutes} business minutes</p>
      {state.responseAt ? <p>First replied: <time dateTime={state.responseAt}>{state.responseAt}</time></p> : state.responseDue && <p>Response due: <time dateTime={state.responseDue}>{state.responseDue}</time></p>}
      <p>Resolution: {(state.resolutionElapsed / 60000).toFixed(1)} / {state.policy.resolution_minutes} business minutes</p>
      {state.resolutionDue && <p>Resolution due: <time dateTime={state.resolutionDue}>{state.resolutionDue}</time></p>}
      {!state.paused && !state.completed && (!state.resolutionDue || (!state.responseAt && !state.responseDue)) && <p className="notice">A deadline is beyond the ten-year forecast. Elapsed time and breaches still track.</p>}
      {state.breaches.length ? state.breaches.map(breach => <p className="notice error" key={breach.metric}>{breach.metric === 'response' ? 'Response' : 'Resolution'} breached at <time dateTime={breach.breached_at}>{breach.breached_at}</time>. This record is permanent.</p>) : <p>No recorded breaches.</p>}
    </> : <p>No matching SLA policy yet.</p>}
    <p className="muted">Auto-receipts and private notes never count as a response. Times shown in UTC; business hours use the policy time zone.{state && !state.asOf && ' Refresh to update elapsed time.'}</p>
    {admin && <Link href="/manage/sla">Manage SLA policies</Link>}
  </section>;
}
