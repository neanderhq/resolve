import { History } from 'lucide-react';
import { InitialsAvatar } from '@/components/house/initials-avatar';
import { Empty, Fold, Properties } from '@/components/ui/display';
import { SettingsSection } from '@/components/ui/settings';
import { operationsData } from '../../../lib/operations.ts';
import { Pager, pageCount } from '../../pager';
import { roleLabel, words } from '../../status';
import { DateLabel, handlePageError, sessionToken } from '../../ui';
import { titled } from '../../../lib/page-title.ts';

const known: Record<string, string> = { 'ticket-archive': 'Archived a ticket', 'ticket-restore': 'Restored a ticket', 'ticket-spam': 'Marked a ticket as spam', 'ticket-not-spam': 'Took a ticket out of spam', 'file-archive': 'Archived a file', 'file-restore': 'Restored a file', 'report-export': 'Downloaded a report', 'csv-import': 'Imported from a file', 'account-deactivate': 'Deactivated an account', 'account-activate': 'Activated an account again', 'staff-departure': 'Handed over and deactivated an account', 'knowledge-save': 'Saved an article', 'knowledge-restore': 'Brought back an earlier version of an article', 'knowledge-category': 'Added an article category', 'role-change': 'Changed a role', 'person-add': 'Added a person', 'invite-email': 'Sent an invitation', 'invite-link': 'Created an invitation link', 'company-name': 'Changed the company name', 'company-logo': 'Changed the company logo', 'company-logo-remove': 'Removed the company logo', 'template.initialized': 'Added the sample data' };
const fields: Record<string, string> = { revision: 'Version it was based on', replacement: 'Handed to (ID)', total: 'Rows in all', number: 'Ticket number', before: 'Before', after: 'After', released: 'Tickets left without an assignee' };
const named = (kind: string) => known[kind] ?? words(kind.replaceAll('.', ' ').replaceAll('-', ' '));
export const metadata = titled('Activity');
export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const { page } = await searchParams, data = await operationsData(await sessionToken(), page).catch(handlePageError);
  return <SettingsSection title="Activity" description="What people changed in this workspace and who downloaded reports. Entries cannot be changed. The history of one ticket is on the ticket itself.">
    <div data-panel="" className="divide-y divide-edge">{!data.events.length && <Empty icon={History} title="Nothing yet">Invitations, role changes, imports, handovers and downloads appear here.</Empty>}
      {data.events.map(event => {
        const details = Object.entries(event.detail).filter(([, value]) => value !== null && value !== '').map(([key, value]): [string, string] => [fields[key] ?? words(key), (event.kind === 'role-change' || key === 'role') && typeof value === 'string' ? roleLabel(value) : typeof value === 'object' ? JSON.stringify(value) : String(value)]);
        const role = (key: string) => roleLabel(String(event.detail[key]));
        // Who it was about, without opening the entry.
        const about = event.about && (event.kind === 'role-change' ? `${event.about}, from ${role('before')} to ${role('after')}` : event.kind === 'person-add' ? `${event.about}, ${role('role')}` : event.about);
        return <Fold key={event.id} title={<span className="flex min-w-0 flex-1 items-center gap-3"><InitialsAvatar id={event.actor_id} name={event.name} size="small" /><span className="min-w-0 flex-1"><span className="block [overflow-wrap:anywhere]">{named(event.kind)}{about && `: ${about}`}</span><span className="block text-xs font-normal text-muted-foreground">{event.name}</span></span><span className="font-normal text-muted-foreground"><DateLabel date={event.created_at} /></span></span>}>
          <Properties items={[['When', <DateLabel key="when" date={event.created_at} time />], ...(event.about ? [['Person', event.about] as [string, string]] : event.resource_id ? [['Record ID', event.resource_id] as [string, string]] : []), ...details]} /></Fold>;
      })}</div>
    <Pager label="Activity pages" page={data.page} pages={pageCount(data.totals.events)} href={next => `/settings/activity?page=${next}`} />
  </SettingsSection>;
}
