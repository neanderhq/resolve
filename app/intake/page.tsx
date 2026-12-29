import { ChevronRight, MailCheck } from 'lucide-react';
import { PageHeading } from '@/components/house/app-shell';
import { InitialsAvatar } from '@/components/house/initials-avatar';
import { Modal } from '@/components/ui/dialog';
import { Badge, Empty, Properties, SectionHeading } from '@/components/ui/display';
import { admin } from '../../lib/auth.ts';
import { transaction } from '../../lib/db.ts';
import { authorized } from '../../lib/resolve.ts';
import { FilterTable } from '../filter-table';
import { ActionForm, SubmitButton } from '../forms';
import { words } from '../status';
import { DateLabel, handlePageError, sessionToken } from '../ui';

const State = ({ state }: { state: string }) => <Badge tone={state === 'reviewed' ? 'success' : state === 'dismissed' ? 'neutral' : 'warning'}>{words(state)}</Badge>;

export default async function IntakePage() {
  const session = await sessionToken();
  const items = await transaction(async client => {
    const user = await authorized(client, session);
    admin(user);
    return (await client.query<{ id: string; sender: string; subject: string; body: string; reason: string; state: string; created_at: Date }>('SELECT id,sender,subject,body,reason,state,created_at FROM mail_intake WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 50', [user.tenant_id])).rows;
  }).catch(handlePageError);
  return <><PageHeading title="Email triage" description="Messages that could not be matched to a ticket. Check who sent one before you create an account or a ticket. No automatic reply is sent." />
    <FilterTable label="Email messages" search="Search messages" noun={['message', 'messages']} empty={<Empty icon={MailCheck} title="Nothing to review">Email that cannot be matched to a ticket waits here. The latest 50 messages are shown.</Empty>}
      filters={[{ key: 'status', label: 'Status', any: 'All statuses', options: [...new Set(items.map(item => item.state))].map(value => ({ value, label: words(value) })) }]}
      head={<tr><th>Message</th><th className="max-sm:hidden">Status</th><th className="max-md:hidden">Date</th><th className="w-12"><span className="sr-only">Open</span></th></tr>}
      rows={items.map(item => ({ id: item.id, text: `${item.subject} ${item.sender}`, facets: { status: item.state }, row: <tr key={item.id} data-row="">
        <td className="w-full"><div className="flex min-w-0 items-center gap-3"><InitialsAvatar name={item.sender} size="small" /><div className="min-w-0"><Modal drawer at={item.id} look="row" label={item.subject || 'No subject'} title={item.subject || 'No subject'} description={item.sender}>
          <div className="min-h-0 divide-y divide-edge overflow-y-auto">
            <section aria-label="Details" className="px-6 py-5"><Properties items={[['Received', <DateLabel key="date" date={item.created_at} time />], ['Status', <State key="state" state={item.state} />], ['Why it is here', item.reason]]} /></section>
            <section className="grid gap-3 px-6 py-5"><SectionHeading title="Message" /><p className="article-text">{item.body}</p></section>
            <section className="grid gap-3 px-6 py-5"><SectionHeading title="Review" /><p className="text-muted-foreground">Neither choice gives the sender access or sends a reply.</p>
              <div className="flex flex-wrap gap-2">{([['reviewed', 'Mark as reviewed', 'default'], ['dismissed', 'Dismiss message', 'secondary']] as const).map(([state, label, look]) => <ActionForm key={state} operation="review-mail" stay actions={<SubmitButton variant={look}>{label}</SubmitButton>}><input type="hidden" name="id" value={item.id} /><input type="hidden" name="state" value={state} /></ActionForm>)}</div></section>
          </div></Modal><p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{item.sender}</p><div className="mt-2 sm:hidden"><State state={item.state} /></div></div></div></td>
        <td className="max-sm:hidden"><State state={item.state} /></td><td className="text-muted-foreground max-md:hidden"><DateLabel date={item.created_at} /></td><td><ChevronRight aria-hidden="true" className="ms-auto size-4 text-muted-foreground" /></td>
      </tr> }))} /></>;
}
