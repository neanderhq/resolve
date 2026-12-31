import { redirect } from 'next/navigation';
import { notificationData } from '../../lib/resolve.ts';
import { titled } from '../../lib/page-title.ts';
import { handlePageError, sessionToken } from '../ui';

export const metadata = titled('Notifications');
/** The address from before notifications had their drawer. */
export default async function NotificationsPage() {
  await notificationData(await sessionToken()).catch(handlePageError);
  redirect('/?open=notifications');
}
