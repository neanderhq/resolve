import Link from 'next/link';
import { ReportExportButton } from './export-button';
import { reportData, reportDefinitions } from '../../lib/reports.ts';
import { Shell, handlePageError, sessionToken } from '../ui';

function LowRatings({ ratings }: { ratings: NonNullable<Awaited<ReturnType<typeof reportData>>['lowRatings']> }) {
  const { from, through, page, hasNext, rows, rangeError } = ratings;
  const pageLink = (next: number) => `/reports?${new URLSearchParams({ from, through, ratingsPage: String(next) })}#low-ratings-heading`;
  return <section className="panel" aria-labelledby="low-ratings-heading">
    <h2 id="low-ratings-heading">Low satisfaction ratings</h2>
    <p>Answered ratings of 1–2 in your ticket scope. Response dates are in UTC.</p>
    <form action="/reports#low-ratings-heading" className="my-4 flex flex-wrap items-end gap-3">
      <label>From<input name="from" type="date" defaultValue={from} aria-invalid={rangeError ? true : undefined} aria-describedby={rangeError ? 'low-ratings-range-error' : undefined} /></label>
      <label>Through<input name="through" type="date" defaultValue={through} aria-invalid={rangeError ? true : undefined} aria-describedby={rangeError ? 'low-ratings-range-error' : undefined} /></label>
      <button className="primary">Apply dates</button>
    </form>
    {rangeError && <p id="low-ratings-range-error" role="alert" className="notice error">{rangeError}</p>}
    {rows.length > 0 && <div className="overflow-x-auto">
      <table className="w-full text-left">
        <thead><tr><th scope="col">Ticket</th><th scope="col">Rating</th><th scope="col">Response date</th><th scope="col">Resolution cycle</th></tr></thead>
        <tbody>{rows.map(row => <tr key={`${row.ticket_id}:${row.cycle}`}>
          <td><Link className="underline" href={`/tickets/${row.ticket_id}`}>{`#${row.number}`}</Link></td>
          <td>{`${row.rating}/5`}</td>
          <td><time dateTime={row.answered_at.toISOString()}>{row.answered_at.toISOString().slice(0, 10)}</time></td>
          <td>{row.cycle}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {!rangeError && rows.length === 0 && <p>No low ratings on this page.</p>}
    {!rangeError && (page > 1 || hasNext) && <nav className="mt-4 flex gap-4" aria-label="Low ratings pages">
      {page > 1 && <Link href={pageLink(page - 1)}>Previous</Link>}
      {hasNext && <Link href={pageLink(page + 1)}>Next</Link>}
    </nav>}
  </section>;
}

export default async function Reports({ searchParams }: { searchParams: Promise<{ from?: string | string[]; through?: string | string[]; ratingsPage?: string | string[] }> }) {
  const data = await reportData(await sessionToken(), await searchParams).catch(handlePageError);
  const mean = (value: number | null) => value === null ? 'Not available' : value.toFixed(2);
  return <Shell user={data.user} active="reports"><div className="page-heading"><div><p className="eyebrow">Resolve reports</p><h1>Reports</h1><p>Only conversations your account can currently access. As of <time dateTime={data.at.toISOString()}>{data.at.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })} UTC</time>.</p></div><div className="report-summary-export max-sm:mt-4"><ReportExportButton url="/api/reports/export?kind=summary" filename="resolve-summary.csv">Download report CSV ↗</ReportExportButton></div></div>
    <div className="report-sections">
    <section className="panel"><h2>Ticket counts</h2><dl><dt>Visible tickets</dt><dd>{data.total}</dd><dt>Backlog</dt><dd>{data.backlog}</dd><dt>Reopen transitions</dt><dd>{data.reopens}</dd></dl><h3>Backlog aging (days)</h3><ul>{['Less than 1', '1 to less than 7', '7 to less than 30', '30 or more'].map((label, index) => <li key={label}>{label}: {data.aging[index]} / {data.backlog}</li>)}</ul><h3>Current workload</h3><ul>{data.workload.map(item => <li key={item.id}>{item.assignee}: {item.count} / {data.backlog}</li>)}</ul></section>
    <section className="panel"><h2>Response and resolution</h2><p>First human public response: {mean(data.response.mean_minutes)} wall-clock minutes; {data.response.count} tickets; sum {mean(data.response.total_minutes)} minutes.</p><p>Latest completed resolution: {mean(data.resolution.mean_minutes)} wall-clock minutes; {data.resolution.count} tickets; sum {mean(data.resolution.total_minutes)} minutes.</p></section>
    <section className="panel"><h2>SLA results</h2><p>Applied policy: {data.sla.eligible} / {data.total} visible tickets.</p><p>Response breached: {data.sla.response_breached} / {data.sla.eligible} eligible; response completed: {data.sla.response_completed} / {data.sla.eligible}.</p><p>Resolution breached: {data.sla.resolution_breached} / {data.sla.eligible} eligible; resolution completed: {data.sla.resolution_completed} / {data.sla.eligible}.</p><p>Eligible minus breached is not a pass count: it includes targets still in progress.</p></section>
    <section className="panel"><h2>Satisfaction</h2><p>Answered: {data.satisfaction.answered} / {data.satisfaction.invited} invitations across resolution cycles.</p><p>Mean rating: {mean(data.satisfaction.mean)} / 5; rating sum {data.satisfaction.rating_sum} / {data.satisfaction.answered} answers. Positive (4–5): {data.satisfaction.positive} / {data.satisfaction.answered} answers.</p></section>
    {data.lowRatings && <LowRatings ratings={data.lowRatings} />}
    <section className="panel"><h2>Definitions and denominators</h2><ul>{reportDefinitions.map(definition => <li key={definition}>{definition}</li>)}</ul></section>
    <section className="panel"><h2>Scoped ticket exports</h2><p>100 tickets per CSV page, ordered by ticket number. No private messages, file content, contact emails or feedback comments are exported. Each download rechecks access; do not combine pages across a changing dataset as an atomic snapshot.</p><nav aria-label="Ticket export pages" className="flex flex-wrap gap-2">{Array.from({ length: Math.max(1, Math.ceil(data.total / 100)) }, (_, index) => <ReportExportButton key={index} url={`/api/reports/export?page=${index + 1}`} filename="resolve-tickets.csv">{`Download ticket page ${index + 1}`}</ReportExportButton>)}</nav></section>
    </div>
  </Shell>;
}
