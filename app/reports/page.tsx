import type { ReactNode } from 'react';
import { PageHeading, PanelHeading } from '@/components/house/app-shell';
import { InitialsAvatar } from '@/components/house/initials-avatar';
import { Fold, Notice, Numbers, ProgressBar } from '@/components/ui/display';
import { ReportExportButton } from './export-button';
import { reportData } from '../../lib/reports.ts';
import { duration } from '../status';
import { DateLabel, handlePageError, sessionToken } from '../ui';
import { weekDates, type Week } from '../../lib/weekly.ts';
import { titled } from '../../lib/page-title.ts';

const counted = [
  'Only tickets you can open now are counted, whenever they were created. Merged and archived tickets are left out.',
  'Open means new, open or waiting for the customer. Age is the time since the ticket was created.',
  'First response is the time until a person on staff first replied to the customer. Automatic messages and private notes do not count.',
  'Resolution is the time until the ticket was last resolved. A ticket that was opened again counts only after it is resolved again.',
  'Service targets use the business hours of the policy. A missed target stays missed. A ticket that is still running is not counted as a success.',
  'Satisfaction is the average of all answers. Without answers there is no average.',
  'The small lines show the last 8 weeks, up to and including today. A week is seven whole days in UTC. New tickets count in the week they were created, times in the week of the reply or the solution, and ratings in the week of the answer. A week without any is left out of an average.',
  'Reports cover up to 10,000 tickets.',
];

const share = (part: number, whole: number) => whole ? part / whole * 100 : 0;
/** A name, its bar and its number. The number says what the bar shows, so color is never needed. */
function Bars({ label, whole, rows, tone = 'neutral' }: { label: string; whole: number; rows: { key: string; name: ReactNode; value: number }[]; tone?: 'neutral' | 'critical' }) {
  return <ul aria-label={label} className="grid gap-3">{rows.map(row => <li key={row.key} className="grid gap-1.5">
    <div className="flex justify-between gap-3"><span className="min-w-0 [overflow-wrap:anywhere]">{row.name}</span><span className="shrink-0 tabular-nums"><strong className="font-medium">{row.value}</strong> <span className="text-muted-foreground">of {whole}</span></span></div>
    <ProgressBar percent={share(row.value, whole)} tone={tone} />
  </li>)}</ul>;
}
export const metadata = titled('Reports');
export default async function Reports() {
  const data = await reportData(await sessionToken()).catch(handlePageError);
  if (data.oversized !== null) return <><PageHeading title="Reports" /><Notice tone="warning" role="alert">{data.oversized}</Notice></>;
  const time = (value: number | null) => value === null ? 'None yet' : duration(value);
  const over = (count: number, nothing: string) => count ? `Average of ${count.toLocaleString('en-US')} ${count === 1 ? 'ticket' : 'tickets'}` : nothing;
  const aging = ['Less than a day', '1 to 7 days', '7 to 30 days', '30 days or more'], pages = Math.max(1, Math.ceil(data.total / 100)), rated = data.satisfaction.mean !== null;
  const trend = (weeks: Week[], value: (week: Week) => number | null, text: (week: Week) => string) => weeks.map(week => ({ value: value(week), text: `${weekDates(week)}: ${text(week)}` }));
  const averages = (weeks: Week[], none: string, text: (mean: number) => string) => trend(weeks, week => week.mean, week => week.mean === null ? none : text(week.mean));
  const nothing = (text: string) => <p className="text-muted-foreground">{text}</p>;
  return <>
    <PageHeading title="Reports" description={<>The tickets you can open now, as of <DateLabel date={data.at} time />.</>}>
      <ReportExportButton url="/api/reports/export?kind=summary" filename="resolve-summary.csv">Download report</ReportExportButton>
    </PageHeading>
    <section data-panel="" aria-label="At a glance" className="mb-4 overflow-clip"><Numbers items={[
      { name: 'Visible tickets', value: data.total.toLocaleString('en-US'), note: `${data.backlog.toLocaleString('en-US')} still open`, trend: trend(data.trends.created, week => week.count, week => `${week.count.toLocaleString('en-US')} new ${week.count === 1 ? 'ticket' : 'tickets'}`) },
      { name: 'First response', value: time(data.response.mean_minutes), note: over(data.response.count, 'No reply from staff yet'), trend: averages(data.trends.response, 'no first replies', mean => `${duration(mean)} on average`) },
      { name: 'Resolution', value: time(data.resolution.mean_minutes), note: over(data.resolution.count, 'No resolved ticket yet'), trend: averages(data.trends.resolution, 'nothing resolved', mean => `${duration(mean)} on average`) },
      { name: 'Satisfaction', value: rated ? `${data.satisfaction.mean!.toFixed(1)} of 5` : 'None yet', note: `${data.satisfaction.answered} of ${data.satisfaction.invited} answered`, trend: averages(data.trends.satisfaction, 'no answers', mean => `${mean.toFixed(1)} of 5`) },
    ]} /></section>
    <div className="grid gap-4 lg:grid-cols-2">
      <section data-panel=""><PanelHeading title="Open tickets by age" description={`Reopened ${data.reopens} ${data.reopens === 1 ? 'time' : 'times'} so far.`} /><div className="px-6 pb-6">{data.backlog ? <Bars label="Open tickets by age" whole={data.backlog} rows={aging.map((name, index) => ({ key: name, name, value: data.aging[index] }))} /> : nothing('No open tickets.')}</div></section>
      <section data-panel=""><PanelHeading title="Open tickets by person" description="Who they are assigned to now." /><div className="px-6 pb-6">{data.workload.length ? <Bars label="Open tickets by person" whole={data.backlog} rows={data.workload.map(item => ({ key: String(item.id), name: item.id !== 'unassigned' ? <span className="inline-flex items-center gap-2"><InitialsAvatar id={String(item.id)} name={item.assignee} size="tiny" />{item.assignee}</span> : item.assignee, value: item.count }))} /> : nothing('No open tickets.')}</div></section>
      <section data-panel=""><PanelHeading title="Service targets" description={`${data.sla.eligible} of ${data.total} tickets have a policy. Those still running are in neither list.`} /><div className="grid gap-4 px-6 pb-6">{data.sla.eligible ? <>
        <Bars label="Finished" whole={data.sla.eligible} rows={[{ key: 'response', name: 'First response given', value: data.sla.response_completed }, { key: 'resolution', name: 'Resolved', value: data.sla.resolution_completed }]} />
        <Bars label="Missed" tone="critical" whole={data.sla.eligible} rows={[{ key: 'response', name: 'First response target missed', value: data.sla.response_breached }, { key: 'resolution', name: 'Resolution target missed', value: data.sla.resolution_breached }]} /></> : nothing('No ticket has a policy yet.')}</div></section>
      <section data-panel=""><PanelHeading title="Satisfaction" description="Answers after a ticket was resolved." /><div className="px-6 pb-6">{data.satisfaction.invited ? <Bars label="Satisfaction answers" whole={data.satisfaction.invited} rows={[{ key: 'answered', name: 'Answered', value: data.satisfaction.answered }, { key: 'positive', name: 'Satisfied or very satisfied', value: data.satisfaction.positive }]} /> : nothing('Customers are asked once a ticket is resolved.')}</div></section>
    </div>
    <section data-panel="" className="mt-4 divide-y divide-edge">
      <div><PanelHeading title="Ticket exports" description="A CSV file for every 100 tickets, in order of number. Private notes, files, email addresses and comments are left out." />
        <nav aria-label="Ticket export pages" className="flex flex-wrap gap-2 px-6 pb-6">{Array.from({ length: pages }, (_, index) => <ReportExportButton key={index} url={`/api/reports/export?page=${index + 1}`} filename="resolve-tickets.csv">{pages === 1 ? 'Download tickets' : `Download ticket page ${index + 1}`}</ReportExportButton>)}</nav></div>
      <Fold title="How these numbers are counted"><ul className="grid list-disc gap-1.5 ps-5 text-muted-foreground">{counted.map(line => <li key={line}>{line}</li>)}</ul></Fold></section>
  </>;
}
