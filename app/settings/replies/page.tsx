import { ChevronRight, MessageSquareText, Plus } from 'lucide-react';
import { InitialsAvatar } from '@/components/house/initials-avatar';
import { Modal } from '@/components/ui/dialog';
import { Empty } from '@/components/ui/display';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { SettingsSection } from '@/components/ui/settings';
import { keepsReplies, teamReplyData, type TeamReply } from '../../../lib/team-replies.ts';
import { FilterTable } from '../../filter-table';
import { ActionForm, ConfirmSubmit, SubmitButton } from '../../forms';
import { DateLabel, handlePageError, sessionToken } from '../../ui';
import { titled } from '../../../lib/page-title.ts';

const Fields = ({ reply }: { reply?: TeamReply }) => <>
  {reply && <><input type="hidden" name="id" value={reply.id} /><input type="hidden" name="reply_version" value={reply.version} /></>}
  <Field label="Title" hint={reply ? undefined : 'What your team looks for in the list.'}><Input name="title" maxLength={100} defaultValue={reply?.title} required /></Field>
  <Field label="Text"><Textarea name="body" rows={10} maxLength={20000} defaultValue={reply?.body} required /></Field></>;

export const metadata = titled('Team replies');
export default async function TeamRepliesPage() {
  const { user, replies } = await teamReplyData(await sessionToken()).catch(handlePageError), keeper = keepsReplies(user.role);
  return <SettingsSection title="Team replies" description={keeper ? 'Answers the whole team can insert into a reply. Inserting never sends.' : 'Answers you can insert into a reply. Administrators and managers change them.'}
    action={keeper && <Modal drawer at="reply" look="default" label="Add reply" icon={<Plus aria-hidden="true" />} title="Add a team reply" description="Everybody on the staff can use it.">
      <ActionForm operation="save-team-reply" layout="window" done="Team reply added" actions={<SubmitButton>Add reply</SubmitButton>}><Fields /></ActionForm></Modal>}>
    <FilterTable label="Team replies" search="Search titles and text" noun={['reply', 'replies']} empty={<Empty icon={MessageSquareText} title="No team replies yet">{keeper ? 'Add the answers your team writes again and again.' : 'An administrator or manager can add them.'}</Empty>}
      head={<tr><th>Reply</th><th className="max-md:hidden">Last changed by</th><th className="max-sm:hidden">Changed</th><th className="w-12"><span className="sr-only">Open</span></th></tr>}
      rows={replies.map(reply => ({ id: reply.id, text: `${reply.title} ${reply.body}`, row: <tr key={reply.id} data-row="">
        <td className="w-full max-w-0 min-w-48"><Modal drawer at={reply.id} look="row" className="block max-w-full truncate" label={reply.title} title={reply.title} description={keeper ? 'Tickets that already use this text do not change.' : undefined}>
          {!keeper ? <p className="article-text overflow-y-auto px-6 py-5">{reply.body}</p> : <div className="min-h-0 divide-y divide-edge overflow-y-auto">
            <ActionForm operation="save-team-reply" stay className="px-6 py-5" actions={<SubmitButton>Save changes</SubmitButton>}><Fields reply={reply} /></ActionForm>
            <ActionForm operation="delete-team-reply" follow done="Team reply deleted" className="px-6 py-5"><input type="hidden" name="id" value={reply.id} /><input type="hidden" name="reply_version" value={reply.version} />
              <p className="text-muted-foreground">Takes it out of everybody’s list. Answers that were already sent stay.</p>
              <ConfirmSubmit label="Delete reply" pending="Deleting…" title={`Delete “${reply.title}”?`}><p>Nobody on the team can insert it any more. This cannot be undone.</p></ConfirmSubmit></ActionForm></div>}
        </Modal><p className="truncate text-xs text-muted-foreground">{reply.body}</p></td>
        <td className="whitespace-nowrap max-md:hidden"><span className="flex items-center gap-2"><InitialsAvatar id={reply.editor_id} name={reply.editor} size="tiny" />{reply.editor}</span></td>
        <td className="whitespace-nowrap text-muted-foreground max-sm:hidden"><DateLabel date={reply.updated_at} /></td><td><ChevronRight aria-hidden="true" className="ms-auto size-4 text-muted-foreground" /></td></tr> }))} />
  </SettingsSection>;
}
