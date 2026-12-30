import Link from 'next/link';
import { AtSign, ChevronRight } from 'lucide-react';
import { PageHeading } from '@/components/house/app-shell';
import { InitialsAvatar } from '@/components/house/initials-avatar';
import { Badge, Empty } from '@/components/ui/display';
import { notificationData } from '../../lib/resolve.ts';
import { FilterTable } from '../filter-table';
import { RowActions } from '../row-actions';
import { DateLabel, handlePageError, sessionToken } from '../ui';
import { titled } from '../../lib/page-title.ts';

export const metadata = titled('Mentions');
export default async function NotificationsPage() {
  const { notifications } = await notificationData(await sessionToken()).catch(handlePageError);
  return <><PageHeading title="Mentions" description="Private notes where a colleague mentioned you. The latest 100, while you still have access to the ticket." />
    <FilterTable label="Mentions" search="Search mentions" noun={['mention', 'mentions']} empty={<Empty icon={AtSign} title="No mentions yet">When a colleague mentions you in a private note, it appears here.</Empty>}
      filters={[{ key: 'status', label: 'Status', any: 'All statuses', options: [{ value: 'unread', label: 'Unread' }, { value: 'read', label: 'Read' }] }]}
      head={<tr><th>Ticket</th><th className="max-sm:hidden">Status</th><th className="max-md:hidden">Date</th><th className="w-12"><span className="sr-only">Actions</span></th></tr>}
      rows={notifications.map(item => ({ id: item.id, text: `${item.subject} ${item.actor}`, facets: { status: item.read_at ? 'read' : 'unread' }, row: <tr key={item.id} data-row="">
        <td className="w-full"><div className="flex min-w-0 items-center gap-3"><InitialsAvatar name={item.actor} size="small" /><div className="min-w-0"><Link prefetch={false} data-row-link="" href={`/tickets/${item.ticket_id}#message-${item.message_id}`} className="[overflow-wrap:anywhere]">{item.subject}</Link>
          <p className="text-xs text-muted-foreground">{item.actor} mentioned you<span className="sm:hidden">{item.read_at ? '' : ' · Unread'}</span></p></div></div></td>
        <td className="max-sm:hidden"><Badge tone={item.read_at ? 'neutral' : 'info'}>{item.read_at ? 'Read' : 'Unread'}</Badge></td><td className="text-muted-foreground max-md:hidden"><DateLabel date={item.created_at} /></td>
        <td>{item.read_at ? <ChevronRight aria-hidden="true" className="ms-auto size-4 text-muted-foreground" /> : <RowActions id={item.id} label={`Actions for ${item.subject}`} actions={[{ label: 'Mark as read', operation: 'read-notification', fields: { id: item.id } }]} />}</td>
      </tr> }))} /></>;
}
