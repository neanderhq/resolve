import { PageHeading } from '@/components/house/app-shell';
import { workspaceData } from '../../../lib/resolve.ts';
import { NewTicketForm } from '../../new-ticket-form';
import { handlePageError, sessionToken } from '../../ui';
import { titled } from '../../../lib/page-title.ts';

export const metadata = titled('New ticket');
export default async function NewTicket() {
  const session = await sessionToken(), { user, groups } = await workspaceData(session).catch(handlePageError);
  return <>
    <PageHeading title="New ticket" description={user.role === 'customer' ? 'Tell us what happened. We answer in the same conversation.' : 'Record a request for a customer.'} />
    <section data-panel="" className="p-6 max-sm:p-4"><NewTicketForm session={session} role={user.role} groups={groups} page /></section>
  </>;
}
