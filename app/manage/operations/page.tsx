import Link from 'next/link';
import { Archive, FileText, History } from 'lucide-react';
import { PageHeading, PanelHeading } from '@/components/house/app-shell';
import { InitialsAvatar } from '@/components/house/initials-avatar';
import { Button } from '@/components/ui/button';
import { Empty, Fold, TableFrame } from '@/components/ui/display';
import { Field, FieldRow } from '@/components/ui/field';
import { Select } from '@/components/ui/input';
import { PageTabs } from '@/components/ui/page-tabs';
import { operationsData } from '../../../lib/operations.ts';
import { ActionForm, SubmitButton } from '../../forms';
import { words } from '../../status';
import { DateLabel, Status, handlePageError, sessionToken } from '../../ui';
import { CsvImport } from './csv-import';

export default async function Operations({ searchParams }: { searchParams: Promise<{ page?: string; tab?: string }> }) {
  const query = await searchParams, data = await operationsData(await sessionToken(), query.page).catch(handlePageError);
  const { user } = data;
  const pager = (tab: string) => data.pages > 1 && <nav aria-label="Operations pages" className="mt-4 flex items-center justify-end gap-2 text-muted-foreground"><p className="me-2">Page {data.page} of {data.pages}</p>
    {([['Previous', data.page - 1], ['Next', data.page + 1]] as const).map(([label, page]) => page >= 1 && page <= data.pages ? <Button key={label} variant="secondary" asChild><Link href={`/manage/operations?tab=${tab}&page=${page}`}>{label}</Link></Button> : <Button key={label} type="button" variant="secondary" disabled>{label}</Button>)}</nav>;
  const about = (text: string) => <p className="mb-3 max-w-3xl text-muted-foreground">{text}</p>;
  const archive = (kind: 'ticket' | 'file', id: string, version: number, archived: Date | null, expected: boolean) => <ActionForm operation="ops-archive" className="justify-items-end" actions={<SubmitButton variant="secondary" size="sm" aria-label={`${archived ? 'Restore' : 'Archive'} ${kind}`}>{archived ? 'Restore' : 'Archive'}</SubmitButton>}>
    <input type="hidden" name="actor_id" value={user.id} /><input type="hidden" name="kind" value={kind} /><input type="hidden" name="id" value={id} /><input type="hidden" name="version" value={version} />{expected && <input type="hidden" name="expected_archived_at" value={archived?.toISOString() ?? ''} />}<input type="hidden" name="action" value={archived ? 'restore' : 'archive'} /></ActionForm>;
  return <><PageHeading title="Operations & audit" description="Tools for administrators. Conversations, access and history are always kept." />
    <PageTabs label="Operations" initial={query.tab} tabs={[
      { value: 'import', label: 'Import', content: <section data-panel=""><PanelHeading title="CSV imports" description={<>Start from a sample: <a data-text-link="" href="/samples/organizations.csv">organizations</a>, <a data-text-link="" href="/samples/contacts.csv">contacts</a> or <a data-text-link="" href="/samples/staff.csv">staff</a>.</>} /><div className="px-6 pb-6"><CsvImport actorId={user.id} /></div></section> },
      { value: 'staff', label: 'Departing staff', content: <div className="grid gap-4"><section data-panel=""><PanelHeading title="Departing staff" description="Hands every ticket and article to someone else, then turns the account off and signs it out. History stays." />
        <ActionForm operation="ops-depart" className="max-w-2xl px-6 pb-6" actions={<SubmitButton variant="destructive" pending="Reassigning…">Reassign and deactivate</SubmitButton>}><input type="hidden" name="actor_id" value={user.id} /><FieldRow>
          <Field label="Departing staff"><Select name="source_id" required><option value="">Choose staff</option>{data.people.filter(person => person.id !== user.id).map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</Select></Field>
          <Field label="Replacement"><Select name="replacement_id" required><option value="">Choose replacement</option>{data.people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</Select></Field></FieldRow>
          <p className="text-xs text-muted-foreground">The replacement must belong to all the groups involved. Tickets without a group need an administrator.</p></ActionForm></section>
        <section data-panel=""><Fold title={<h2 className="text-base leading-6 font-semibold">Administrator recovery</h2>}><p className="text-muted-foreground">An active administrator can use <Link data-text-link="" href="/recover">password recovery</Link>. It needs a working email provider, expires after 30 minutes and ends old sessions. There is no default password and no way around it. Without email or an active administrator, follow the database recovery procedure in the handover. Do not overwrite accounts or run the first setup again.</p></Fold></section></div> },
      { value: 'tickets', label: 'Tickets', count: data.totals.tickets, content: <>{about('Archiving hides a ticket from lists, reports, files and email. Restoring brings it back with the same status and access. It does not pause SLA time.')}
        <TableFrame label="Tickets to archive or restore" after={!data.tickets.length && <Empty icon={Archive} title="No tickets" />}><thead><tr><th>Ticket</th><th className="max-sm:hidden">Status</th><th className="max-sm:hidden">Archive</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{data.tickets.map(ticket => <tr key={ticket.id}><td className="[overflow-wrap:anywhere]"><span className="text-muted-foreground">#{ticket.number}</span> {ticket.subject}</td><td className="max-sm:hidden"><Status status={ticket.status} /></td><td className="max-sm:hidden">{ticket.archived_at ? 'Archived' : 'Active'}</td><td>{archive('ticket', ticket.id, ticket.version, ticket.archived_at, false)}</td></tr>)}</tbody></TableFrame>{pager('tickets')}</> },
      { value: 'files', label: 'Files', count: data.totals.files, content: <>{about('An archived file disappears from its message and cannot be downloaded. Restoring brings back the original.')}
        <TableFrame label="Files to archive or restore" after={!data.files.length && <Empty icon={FileText} title="No files" />}><thead><tr><th>File</th><th className="max-sm:hidden">Archive</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{data.files.map(file => <tr key={file.id}><td className="[overflow-wrap:anywhere]">{file.filename}</td><td className="max-sm:hidden">{file.archived_at ? 'Archived' : 'Active'}</td><td>{archive('file', file.id, file.archive_version, file.archived_at, true)}</td></tr>)}</tbody></TableFrame>{pager('files')}</> },
      { value: 'audit', label: 'Audit', count: data.totals.events, content: <><section data-panel="" className="divide-y divide-edge"><PanelHeading title="Audit history" description="Entries cannot be changed. The history of one ticket is on the ticket itself." />{!data.events.length && <Empty icon={History} title="No events yet" />}
        {data.events.map(event => <Fold key={event.id} title={<span className="flex min-w-0 items-center gap-3"><InitialsAvatar name={event.name} size="small" /><span className="min-w-0"><span className="block [overflow-wrap:anywhere]">{words(event.kind.replaceAll('.', ' ').replaceAll('-', ' '))}</span><span className="block text-xs font-normal text-muted-foreground">{event.name} · <DateLabel date={event.created_at} /></span></span></span>}><p className="text-xs text-muted-foreground">Resource: {event.resource_id ?? 'Business operation'}</p><pre className="overflow-x-auto rounded-lg bg-muted p-3 text-xs">{JSON.stringify(event.detail, null, 2)}</pre></Fold>)}</section>{pager('audit')}</> },
    ]} />
    <p className="mt-4 text-xs text-muted-foreground">Archive or restore an article in the <Link data-text-link="" href="/manage/knowledge">knowledge base</Link>.</p></>;
}
