import Link from 'next/link';
import { Archive, FileText } from 'lucide-react';
import { Badge, Empty, TableFrame } from '@/components/ui/display';
import { PageTabs } from '@/components/ui/page-tabs';
import { SettingsSection } from '@/components/ui/settings';
import { operationsData } from '../../../lib/operations.ts';
import { Pager, pageCount } from '../../pager';
import { RowActions } from '../../row-actions';
import { Status, handlePageError, sessionToken } from '../../ui';
import { titled } from '../../../lib/page-title.ts';

const Kept = ({ archived }: { archived: boolean }) => <Badge tone={archived ? 'neutral' : 'success'}>{archived ? 'Archived' : 'In use'}</Badge>;
export const metadata = titled('Archive');
export default async function ArchivePage({ searchParams }: { searchParams: Promise<{ page?: string; tab?: string }> }) {
  const query = await searchParams, data = await operationsData(await sessionToken(), query.page).catch(handlePageError);
  const pager = (tab: string, label: string, total: number) => <Pager label={label} page={data.page} pages={pageCount(total)} href={page => `/settings/archive?tab=${tab}&page=${page}`} />;
  const about = (text: string) => <p className="mb-3 max-w-3xl text-muted-foreground">{text}</p>;
  const menu = (kind: 'ticket' | 'file', id: string, name: string, version: number, archived: Date | null) => <RowActions id={id} label={`Actions for ${name}`} actions={[{ label: `${archived ? 'Restore' : 'Archive'} ${kind}`, operation: 'ops-archive',
    fields: { actor_id: data.user.id, kind, id, version, action: archived ? 'restore' : 'archive', ...(kind === 'file' ? { expected_archived_at: archived?.toISOString() ?? '' } : {}) } }]} />;
  return <SettingsSection title="Archive" description={<>Put tickets and files away without deleting them. Articles are archived in the <Link data-text-link="" href="/manage/knowledge">knowledge base</Link>.</>}>
    <PageTabs label="Archive" initial={query.tab} tabs={[
      { value: 'tickets', label: 'Tickets', count: data.totals.tickets, content: <>{about('An archived ticket leaves lists, reports, files and email. Restoring brings it back with the same status and access. Service targets keep running.')}
        <TableFrame label="Tickets to archive or restore" after={!data.tickets.length && <Empty icon={Archive} title="No tickets yet">Tickets appear here as they arrive.</Empty>}><thead><tr><th>Ticket</th><th className="max-sm:hidden">Status</th><th>Archive</th><th className="w-12"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{data.tickets.map(ticket => <tr key={ticket.id} data-record={ticket.id}><td className="w-full [overflow-wrap:anywhere]"><span className="line-clamp-1 font-medium" title={ticket.subject}>{ticket.subject}</span><span className="block text-xs text-muted-foreground">#{ticket.number}</span></td><td className="max-sm:hidden"><Status status={ticket.status} /></td><td><Kept archived={Boolean(ticket.archived_at)} /></td><td>{menu('ticket', ticket.id, `#${ticket.number}`, ticket.version, ticket.archived_at)}</td></tr>)}</tbody></TableFrame>{pager('tickets', 'Ticket pages', data.totals.tickets)}</> },
      { value: 'files', label: 'Files', count: data.totals.files, content: <>{about('An archived file leaves its message and cannot be downloaded. Restoring brings back the original.')}
        <TableFrame label="Files to archive or restore" after={!data.files.length && <Empty icon={FileText} title="No files yet">Files people attach to messages appear here.</Empty>}><thead><tr><th>File</th><th>Archive</th><th className="w-12"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{data.files.map(file => <tr key={file.id} data-record={file.id}><td className="w-full font-medium [overflow-wrap:anywhere]">{file.filename}</td><td><Kept archived={Boolean(file.archived_at)} /></td><td>{menu('file', file.id, file.filename, file.archive_version, file.archived_at)}</td></tr>)}</tbody></TableFrame>{pager('files', 'File pages', data.totals.files)}</> },
    ]} /></SettingsSection>;
}
