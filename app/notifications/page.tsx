import Link from 'next/link';
import { AtSign } from 'lucide-react';
import { PageHeading } from '@/components/house/app-shell';
import { InitialsAvatar } from '@/components/house/initials-avatar';
import { Badge, Empty } from '@/components/ui/display';
import { notificationData } from '../../lib/resolve.ts';
import { ActionForm, SubmitButton } from '../forms';
import { DateLabel, handlePageError, sessionToken } from '../ui';

export default async function NotificationsPage() {
  const { notifications } = await notificationData(await sessionToken()).catch(handlePageError);
  return <><PageHeading title="Mentions" description="Private notes where a colleague mentioned you. The latest 100, while you still have access to the ticket." />
    <section data-panel="" aria-label="Mentions">{notifications.length === 0 ? <Empty icon={AtSign} title="No mentions yet">When a colleague mentions you in a private note, it appears here.</Empty>
      : <ul data-panel-list="" className="[&>:first-child]:border-t-0">{notifications.map(item => <li key={item.id} className="flex-wrap">
        <InitialsAvatar name={item.actor} size="small" />
        <div className="min-w-0 flex-1 basis-48"><Link href={`/tickets/${item.ticket_id}#message-${item.message_id}`} className="font-medium underline-offset-4 [overflow-wrap:anywhere] hover:underline">{item.subject}</Link>
          <p className="text-xs text-muted-foreground">{item.actor} mentioned you · <DateLabel date={item.created_at} /></p></div>
        {item.read_at ? <span className="text-xs text-muted-foreground">Read</span> : <><Badge tone="info">Unread</Badge><ActionForm operation="read-notification" actions={<SubmitButton variant="secondary" size="sm">Mark as read</SubmitButton>}><input type="hidden" name="id" value={item.id} /></ActionForm></>}
      </li>)}</ul>}</section></>;
}
