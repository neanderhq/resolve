import Link from 'next/link';
import { notificationData } from '../../lib/resolve.ts';
import { ActionForm } from '../forms';
import { DateLabel, Shell, handlePageError, sessionToken } from '../ui';

export default async function NotificationsPage() {
  const { user, notifications } = await notificationData(await sessionToken()).catch(handlePageError);
  return <Shell user={user} active="notifications"><div className="page-heading"><div><p className="eyebrow">Staff only</p><h1>Your mentions</h1><p className="muted">Private notifications, visible only while you still have ticket access. Latest 100 mentions.</p></div></div><section className="panel">{notifications.length === 0 && <p>No mentions available.</p>}{notifications.map(notification => <article key={notification.id}><h2><Link href={`/tickets/${notification.ticket_id}#message-${notification.message_id}`}>{notification.subject}</Link></h2><p>{notification.actor} mentioned you · <DateLabel date={notification.created_at} /> · {notification.read_at ? 'Read' : 'Unread'}</p>{!notification.read_at && <ActionForm operation="read-notification"><input type="hidden" name="id" value={notification.id} /><button className="secondary">Mark as read</button></ActionForm>}</article>)}</section></Shell>;
}
