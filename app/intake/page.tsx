import { MailCheck } from 'lucide-react';
import { PageHeading } from '@/components/house/app-shell';
import { InitialsAvatar } from '@/components/house/initials-avatar';
import { Badge, Empty, Fold } from '@/components/ui/display';
import { Select } from '@/components/ui/select';
import { admin } from '../../lib/auth.ts';
import { transaction } from '../../lib/db.ts';
import { authorized } from '../../lib/resolve.ts';
import { ActionForm, SubmitButton } from '../forms';
import { words } from '../status';
import { DateLabel, handlePageError, sessionToken } from '../ui';

export default async function IntakePage() {
  const session = await sessionToken();
  const items = await transaction(async client => {
    const user = await authorized(client, session);
    admin(user);
    return (await client.query<{ id: string; sender: string; subject: string; body: string; reason: string; state: string; created_at: Date }>('SELECT id,sender,subject,body,reason,state,created_at FROM mail_intake WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 50', [user.tenant_id])).rows;
  }).catch(handlePageError);
  return <><PageHeading title="Email triage" description="Messages that could not be matched to a ticket. Check who sent one before you create an account or a ticket. No automatic reply is sent." />
    <section data-panel="" aria-label="Email messages">{!items.length && <Empty icon={MailCheck} title="Nothing to review">Email that cannot be matched to a ticket waits here. The latest 50 messages are shown.</Empty>}
      {items.length > 0 && <ul className="divide-y divide-edge">{items.map(item => <li key={item.id} className="flex gap-3 px-6 py-4 max-sm:px-4">
        <InitialsAvatar name={item.sender} size="small" />
        <div className="grid min-w-0 flex-1 gap-2">
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1"><div className="min-w-0"><h2 className="font-medium [overflow-wrap:anywhere]">{item.subject}</h2><p className="text-xs text-muted-foreground">{item.sender} · <DateLabel date={item.created_at} /></p></div><Badge tone={item.state === 'reviewed' ? 'success' : item.state === 'dismissed' ? 'neutral' : 'info'}>{words(item.state)}</Badge></div>
          <p className="text-muted-foreground">{item.reason}</p>
          <Fold inline title="Read the message"><p className="article-text">{item.body}</p></Fold>
          <ActionForm operation="review-mail" className="flex flex-wrap items-center gap-2" actions={<SubmitButton variant="secondary">Record review</SubmitButton>}><input type="hidden" name="id" value={item.id} />
            <label className="w-full sm:w-72"><span className="sr-only">Review outcome</span><Select name="state" options={[{ value: 'reviewed', label: 'Reviewed — no access granted' }, { value: 'dismissed', label: 'Dismissed' }]} /></label></ActionForm>
        </div></li>)}</ul>}</section></>;
}
