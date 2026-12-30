import { ChevronRight, Plus, UsersRound } from 'lucide-react';
import { GroupAvatar } from '@/components/house/group-avatar';
import { InitialsAvatar } from '@/components/house/initials-avatar';
import { Modal } from '@/components/ui/dialog';
import { Empty, SectionHeading } from '@/components/ui/display';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { SettingsSection } from '@/components/ui/settings';
import { directory } from '../../../lib/resolve.ts';
import { SavingText } from '../../saving-text';
import { FilterTable } from '../../filter-table';
import { ActionForm, SubmitButton } from '../../forms';
import { RowActions } from '../../row-actions';
import { sessionToken, handlePageError } from '../../ui';
import { titled } from '../../../lib/page-title.ts';

export const metadata = titled('Groups');
export default async function GroupsPage() {
  const { user, contacts, groups, members } = await directory(await sessionToken()).catch(handlePageError);
  const admin = user.role === 'admin';
  return <SettingsSection title="Groups" description={admin ? 'Agents and managers see the tickets of their groups. Everyone on your team sees tickets without a group.' : 'The groups you work in. An administrator makes changes.'}
    action={admin && <Modal at="group" look="default" label="Create group" icon={<Plus aria-hidden="true" />} title="Create a group"><ActionForm operation="group" stay layout="window" actions={<SubmitButton pending="Creating…">Create group</SubmitButton>}><Field label="Group name"><Input name="name" maxLength={200} required /></Field></ActionForm></Modal>}>
    <FilterTable label="Groups" search="Search groups" noun={['group', 'groups']} empty={<Empty icon={UsersRound} title="No groups yet">A group decides which tickets its members can see and answer.</Empty>}
      head={<tr><th>Name</th><th>Members</th>{admin && <th className="w-12"><span className="sr-only">Open</span></th>}</tr>}
      rows={groups.map(group => {
        const inside = members.filter(member => member.group_id === group.id).map(member => contacts.find(person => person.id === member.user_id) ?? { id: member.user_id, name: 'Unknown', email: '' });
        return { id: group.id, text: group.name, row: <tr key={group.id} data-row={admin ? '' : undefined}><td><div className="flex items-center gap-3"><GroupAvatar id={group.id} name={group.name} icon={UsersRound} size="small" />{!admin ? <span className="font-medium">{group.name}</span> : <Modal drawer at={group.id} look="row" label={group.name} title={group.name} description="Members work this group’s tickets. Removing somebody ends that access at once.">
          <div className="min-h-0 divide-y divide-edge overflow-y-auto">
            <section aria-label="Details"><SavingText operation="group" name="name" label="Name" value={group.name} fields={{ id: group.id }} /></section>
            <section className="grid gap-4 px-6 py-5"><SectionHeading title="Members" />
              <ActionForm operation="membership" stay className="flex flex-wrap items-end gap-2" actions={<SubmitButton variant="secondary" className="max-md:h-11">Add to group</SubmitButton>}><input type="hidden" name="group_id" value={group.id} /><Field label="Add staff member" className="min-w-48 flex-1"><Select name="user_id" required options={[{ value: '', label: 'Choose staff' }, ...contacts.filter(person => person.active && person.role !== 'customer' && !inside.some(member => member.id === person.id)).map(person => ({ value: person.id, label: person.name }))]} /></Field></ActionForm>
              {!inside.length && <p className="text-muted-foreground">Nobody yet.</p>}
              <ul className="grid gap-2">{inside.map(member => <li key={member.id} className="flex items-center gap-3"><InitialsAvatar id={member.id} name={member.name} size="small" /><span className="min-w-0 flex-1"><span className="block">{member.name}</span><span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{member.email}</span></span>
                <RowActions id={`${group.id}-${member.id}`} label={`Actions for ${member.name}`} actions={[{ label: 'Remove from group', operation: 'membership', fields: { group_id: group.id, user_id: member.id, remove: 'yes' } }]} /></li>)}</ul></section>
          </div></Modal>}</div></td>
          <td><span className="flex items-center gap-2 whitespace-nowrap">{inside.length > 0 && <span aria-hidden="true" className="flex -space-x-1.5 max-sm:hidden">{inside.slice(0, 5).map(member => <InitialsAvatar key={member.id} id={member.id} name={member.name} size="tiny" />)}</span>}{inside.length} {inside.length === 1 ? 'member' : 'members'}</span></td>{admin && <td><ChevronRight aria-hidden="true" className="ms-auto size-4 text-muted-foreground" /></td>}</tr> };
      })} />
  </SettingsSection>;
}
