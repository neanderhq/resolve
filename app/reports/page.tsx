import { ReportExportButton } from './export-button';
import { reportData, reportDefinitions } from '../../lib/reports.ts';
import { Shell, handlePageError, sessionToken } from '../ui';

export default async function Reports() {
  const data = await reportData(await sessionToken()).catch(handlePageError);
  if (data.oversized !== null) {
    return <Shell user={data.user} active="reports"><div className="page-heading"><h1>Reports</h1></div><p role="alert">{data.oversized}</p></Shell>;
  }
  const mean = (value: number | null) => value === null ? 'Not available' : value.toFixed(2);
  return <Shell user={data.user} active="reports"><div className="page-heading"><div><p className="eyebrow">Neander Customer Help Desk reports</p><h1>Reports</h1><p>Only conversations your account can currently access. As of <time dateTime={data.at.toISOString()}>{data.at.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })} UTC</time>.</p></div><div className="report-summary-export max-sm:mt-4"><ReportExportButton url="/api/reports/export?kind=summary" filename="resolve-summary.csv">Download report CSV ↗</ReportExportButton></div></div>
    <div className="report-sections">
    <section className="panel"><h2>Ticket counts</h2><dl><dt>Visible tickets</dt><dd>{data.total}</dd><dt>Backlog</dt><dd>{data.backlog}</dd><dt>Reopen transitions</dt><dd>{data.reopens}</dd></dl><h3>Backlog aging (days)</h3><ul>{['Less than 1', '1 to less than 7', '7 to less than 30', '30 or more'].map((label, index) => <li key={label}>{label}: {data.aging[index]} / {data.backlog}</li>)}</ul><h3>Current workload</h3><ul>{data.workload.map(item => <li key={item.id}>{item.assignee}: {item.count} / {data.backlog}</li>)}</ul></section>
    <section className="panel"><h2>Response and resolution</h2><p>First human public response: {mean(data.response.mean_minutes)} wall-clock minutes; {data.response.count} tickets; sum {mean(data.response.total_minutes)} minutes.</p><p>Latest completed resolution: {mean(data.resolution.mean_minutes)} wall-clock minutes; {data.resolution.count} tickets; sum {mean(data.resolution.total_minutes)} minutes.</p></section>
    <section className="panel"><h2>SLA results</h2><p>Applied policy: {data.sla.eligible} / {data.total} visible tickets.</p><p>Response breached: {data.sla.response_breached} / {data.sla.eligible} eligible; response completed: {data.sla.response_completed} / {data.sla.eligible}.</p><p>Resolution breached: {data.sla.resolution_breached} / {data.sla.eligible} eligible; resolution completed: {data.sla.resolution_completed} / {data.sla.eligible}.</p><p>Eligible minus breached is not a pass count: it includes targets still in progress.</p></section>
    <section className="panel"><h2>Satisfaction</h2><p>Answered: {data.satisfaction.answered} / {data.satisfaction.invited} invitations across resolution cycles.</p><p>Mean rating: {mean(data.satisfaction.mean)} / 5; rating sum {data.satisfaction.rating_sum} / {data.satisfaction.answered} answers. Positive (4–5): {data.satisfaction.positive} / {data.satisfaction.answered} answers.</p></section>
    <section className="panel"><h2>Definitions and denominators</h2><ul>{reportDefinitions.map(definition => <li key={definition}>{definition}</li>)}</ul></section>
    <section className="panel"><h2>Scoped ticket exports</h2><p>100 tickets per CSV page, ordered by ticket number. No private messages, file content, contact emails or feedback comments are exported. Each download rechecks access; do not combine pages across a changing dataset as an atomic snapshot.</p><nav aria-label="Ticket export pages" className="flex flex-wrap gap-2">{Array.from({ length: Math.max(1, Math.ceil(data.total / 100)) }, (_, index) => <ReportExportButton key={index} url={`/api/reports/export?page=${index + 1}`} filename="resolve-tickets.csv">{`Download ticket page ${index + 1}`}</ReportExportButton>)}</nav></section>
    </div>
  </Shell>;
}
