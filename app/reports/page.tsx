import type { ReactNode } from 'react';
import { CircleCheck, Clock, Inbox, Smile } from 'lucide-react';
import { PageHeading, PanelHeading } from '@/components/house/app-shell';
import { Fold, Notice } from '@/components/ui/display';
import { ReportExportButton } from './export-button';
import { reportData, reportDefinitions } from '../../lib/reports.ts';
import { handlePageError, sessionToken } from '../ui';

const share = (part: number, whole: number) => whole ? part / whole * 100 : 0;
/** A name, its bar and its number. The number says what the bar shows, so color is never needed. */
function Bars({ label, whole, rows, tone = 'neutral' }: { label: string; whole: number; rows: { key: string; name: string; value: number }[]; tone?: 'neutral' | 'critical' }) {
  return <ul aria-label={label} className="grid gap-3">{rows.map(row => <li key={row.key} className="grid gap-1.5">
    <div className="flex justify-between gap-3"><span className="min-w-0 [overflow-wrap:anywhere]">{row.name}</span><span className="shrink-0 tabular-nums"><strong className="font-medium">{row.value}</strong> <span className="text-muted-foreground">of {whole}</span></span></div>
    <div aria-hidden="true" data-progress-track="" className="h-1.5 overflow-hidden rounded-full bg-muted"><div data-progress-fill={tone} className="h-full rounded-full" style={{ width: `${share(row.value, whole)}%` }} /></div>
  </li>)}</ul>;
}
function Tile({ icon, tone, name, value, note }: { icon: ReactNode; tone: string; name: string; value: ReactNode; note: string }) {
  return <div data-panel="" data-stat="" className="grid content-start gap-1 p-5"><p className="flex items-center justify-between gap-2 text-muted-foreground">{name}<span data-widget-icon={tone} className="[&>svg]:size-4">{icon}</span></p><strong className="text-2xl leading-8 font-semibold tracking-tight tabular-nums">{value}</strong><p className="text-xs text-muted-foreground">{note}</p></div>;
}

export default async function Reports() {
  const data = await reportData(await sessionToken()).catch(handlePageError);
  if (data.oversized !== null) return <><PageHeading title="Reports" /><Notice tone="warning" role="alert">{data.oversized}</Notice></>;
  const mean = (value: number | null) => value === null ? '—' : value.toFixed(2);
  const minutes = (value: number | null) => value === null ? '—' : `${Math.round(value * 10) / 10} min`;
  const aging = ['Less than 1', '1 to less than 7', '7 to less than 30', '30 or more'];
  return <>
    <PageHeading title="Reports" description={<>Conversations you can currently access, as of <time dateTime={data.at.toISOString()}>{data.at.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })} UTC</time>.</>}>
      <ReportExportButton url="/api/reports/export?kind=summary" filename="resolve-summary.csv">Download report</ReportExportButton>
    </PageHeading>
    <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Tile icon={<Inbox aria-hidden="true" />} tone="work" name="Visible tickets" value={data.total} note={`${data.backlog} in the backlog`} />
      <Tile icon={<Clock aria-hidden="true" />} tone="attention" name="First response" value={minutes(data.response.mean_minutes)} note={`Average over ${data.response.count} ${data.response.count === 1 ? 'ticket' : 'tickets'}`} />
      <Tile icon={<CircleCheck aria-hidden="true" />} tone="complete" name="Resolution" value={minutes(data.resolution.mean_minutes)} note={`Average over ${data.resolution.count} ${data.resolution.count === 1 ? 'ticket' : 'tickets'}`} />
      <Tile icon={<Smile aria-hidden="true" />} tone="status" name="Satisfaction" value={data.satisfaction.mean === null ? '—' : `${mean(data.satisfaction.mean)} / 5`} note={`${data.satisfaction.answered} of ${data.satisfaction.invited} answered`} />
    </div>
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <section data-panel=""><PanelHeading title="Ticket counts" description="Backlog by age, in days." value={data.backlog} note="Backlog" /><div className="grid gap-4 px-6 pb-6"><Bars label="Backlog by age" whole={data.backlog} rows={aging.map((name, index) => ({ key: name, name, value: data.aging[index] }))} /><p className="text-muted-foreground">Reopened {data.reopens} {data.reopens === 1 ? 'time' : 'times'}.</p></div></section>
      <section data-panel=""><PanelHeading title="Current workload" description="Backlog tickets by assignee." /><div className="px-6 pb-6">{data.workload.length ? <Bars label="Workload by assignee" whole={data.backlog} rows={data.workload.map(item => ({ key: String(item.id), name: item.assignee, value: item.count }))} /> : <p className="text-muted-foreground">No open tickets.</p>}</div></section>
      <section data-panel=""><PanelHeading title="SLA results" description={`A policy applies to ${data.sla.eligible} of ${data.total} visible tickets.`} /><div className="grid gap-4 px-6 pb-6">
        <Bars label="Completed targets" whole={data.sla.eligible} rows={[{ key: 'response', name: 'Response completed', value: data.sla.response_completed }, { key: 'resolution', name: 'Resolution completed', value: data.sla.resolution_completed }]} />
        <Bars label="Breached targets" tone="critical" whole={data.sla.eligible} rows={[{ key: 'response', name: 'Response breached', value: data.sla.response_breached }, { key: 'resolution', name: 'Resolution breached', value: data.sla.resolution_breached }]} />
        <p className="text-xs text-muted-foreground">The rest is not a pass count: it includes targets still in progress.</p></div></section>
      <section data-panel=""><PanelHeading title="Satisfaction" description="Answers across all resolutions." value={data.satisfaction.mean === null ? '—' : mean(data.satisfaction.mean)} note="Average out of 5" /><div className="px-6 pb-6"><Bars label="Satisfaction answers" whole={data.satisfaction.answered} rows={[{ key: 'positive', name: 'Positive answers (4–5)', value: data.satisfaction.positive }]} /></div></section>
    </div>
    <section data-panel="" className="mt-4"><PanelHeading title="Ticket exports" description="100 tickets in each file, in order of ticket number. Private notes, files, contact emails and feedback comments are left out." />
      <nav aria-label="Ticket export pages" className="flex flex-wrap gap-2 px-6 pb-6">{Array.from({ length: Math.max(1, Math.ceil(data.total / 100)) }, (_, index) => <ReportExportButton key={index} url={`/api/reports/export?page=${index + 1}`} filename="resolve-tickets.csv">{`Download ticket page ${index + 1}`}</ReportExportButton>)}</nav></section>
    <section data-panel="" className="mt-4"><Fold title={<h2 className="text-base leading-6 font-semibold">Definitions and denominators</h2>}><ul className="grid list-disc gap-1.5 ps-5 text-muted-foreground">{[...reportDefinitions, `First response in total: ${mean(data.response.total_minutes)} minutes. Resolution in total: ${mean(data.resolution.total_minutes)} minutes. Rating sum: ${data.satisfaction.rating_sum}.`].map(definition => <li key={definition}>{definition}</li>)}</ul></Fold></section>
  </>;
}
