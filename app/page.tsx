import { titled } from '../lib/page-title.ts';
import { workspaceData } from '../lib/resolve.ts';
import { InboxView } from './inbox-view';
import { NewTicketForm } from './new-ticket-form';
import { SignIn, sessionToken, handlePageError } from './ui';

export const dynamic = 'force-dynamic';
export const generateMetadata = async () => titled(await sessionToken() ? 'Tickets' : 'Sign in');
export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await sessionToken();
  if (!session) return <SignIn />;
  const query = await searchParams;
  const { user, tickets, counts, groups, filters, used, views, total, everywhere, excerpts, page, pages, pageSize, assignees } = await workspaceData(session, query).catch(handlePageError);
  return <InboxView actorId={user.id} staff={user.role !== 'customer'} afterSetup={query.setup === 'complete'} tickets={tickets} counts={counts} groups={groups}
    assignees={assignees} filters={filters} used={used} views={views.map(({ id, name }) => ({ id, name }))} openView={typeof query.view === 'string' ? query.view : ''}
    total={total} everywhere={everywhere} excerpts={excerpts} page={page} pages={pages} pageSize={pageSize}
    newTicket={<NewTicketForm session={session} role={user.role} groups={groups} />} />;
}
