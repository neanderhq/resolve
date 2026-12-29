import type { ReactNode } from 'react';
import { Building2, Plus, UsersRound } from 'lucide-react';
import { PageHeading } from '@/components/house/app-shell';
import { InitialsAvatar } from '@/components/house/initials-avatar';
import { SecretInput } from '@/components/house/secret-input';
import { Modal, WindowBody } from '@/components/ui/dialog';
import { Badge, Empty, TableFrame } from '@/components/ui/display';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { PageTabs } from '@/components/ui/page-tabs';
import { directory } from '../../lib/resolve.ts';
import { ActionForm, InviteForm, SubmitButton } from '../forms';
import { roleLabel } from '../status';
import { sessionToken, handlePageError } from '../ui';

export default async function Manage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { user, contacts, organizations, groups, members } = await directory(await sessionToken()).catch(handlePageError);
  const admin = user.role === 'admin', { tab } = await searchParams, plus = <Plus aria-hidden="true" />;
  const inGroup = (id: string) => members.filter(member => member.group_id === id);

  const people = <TableFrame label="People">
    <thead><tr><th>Name</th><th className="max-md:hidden">Organization</th><th className="max-sm:hidden">Role</th><th>Status</th></tr></thead>
    <tbody>{contacts.map(person => <tr key={person.id} data-row={admin ? '' : undefined} data-person={person.id}>
      <td><div className="flex min-w-0 items-center gap-3"><InitialsAvatar id={person.id} name={person.name} size="small" /><div className="min-w-0">
        {!admin ? <p className="font-medium">{person.name}</p> : <Modal drawer at={person.id} look="row" label={person.name} title={person.name} description={person.email}>
          <div className="min-h-0 divide-y divide-edge overflow-y-auto">
            <ActionForm operation="update-contact" className="px-6 py-5" actions={<SubmitButton>Save contact</SubmitButton>}><input type="hidden" name="id" value={person.id} />
              <Field label="Name"><Input name="name" defaultValue={person.name} maxLength={200} required /></Field>
              {person.role === 'customer' && <Field label="Organization" hint="Existing tickets keep their original organization."><Select name="organization_id" defaultValue={person.organization_id || ''} options={[{ value: '', label: 'Individual contact' }, ...organizations.map(org => ({ value: org.id, label: org.name }))]} /></Field>}
            </ActionForm>
            {person.active && person.id !== user.id && <>{person.can_invite && <InviteForm userId={person.id} />}
              <ActionForm operation="deactivate-contact" className="px-6 py-5" actions={<SubmitButton variant="destructive" pending="Deactivating…">Deactivate account</SubmitButton>}><input type="hidden" name="id" value={person.id} />
                <p className="text-muted-foreground">Deactivating signs the person out and stops their links. No record is deleted.</p></ActionForm></>}
          </div></Modal>}
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{person.email}<span className="sm:hidden"> · {roleLabel(person.role)}</span></p></div></div></td>
      <td className="max-md:hidden">{person.organization || <span className="text-muted-foreground">None</span>}</td><td className="whitespace-nowrap max-sm:hidden">{roleLabel(person.role)}</td><td><Badge tone={person.active ? 'success' : 'neutral'}>{person.active ? 'Active' : 'Inactive'}</Badge></td>
    </tr>)}</tbody></TableFrame>;

  const orgs = <TableFrame label="Organizations" after={!organizations.length && <Empty icon={Building2} title="No organizations yet">Add one to keep its customers together.</Empty>}>
    <thead><tr><th>Name</th><th className="text-end">People</th></tr></thead>
    <tbody>{organizations.map(org => <tr key={org.id} data-row=""><td><Modal drawer at={org.id} look="row" label={org.name} title="Rename organization"><ActionForm operation="organization" layout="window" actions={<SubmitButton>Save name</SubmitButton>}><input type="hidden" name="id" value={org.id} /><Field label="Organization name"><Input name="name" defaultValue={org.name} maxLength={200} required /></Field></ActionForm></Modal></td><td className="text-end tabular-nums">{contacts.filter(person => person.organization_id === org.id).length}</td></tr>)}</tbody></TableFrame>;

  const teams = <TableFrame label="Groups" after={!groups.length && <Empty icon={UsersRound} title="No groups yet">A group decides which tickets its members can see and answer.</Empty>}>
    <thead><tr><th>Name</th><th>Members</th></tr></thead>
    <tbody>{groups.map(group => {
      const inside = inGroup(group.id).map(member => ({ id: member.user_id, name: contacts.find(person => person.id === member.user_id)?.name ?? 'Unknown' }));
      return <tr key={group.id} data-row={admin ? '' : undefined}><td>{!admin ? <span className="font-medium">{group.name}</span> : <Modal drawer at={group.id} look="row" label={group.name} title={group.name} description="Members work this group’s tickets. Removing someone ends that access at once.">
        <div className="min-h-0 divide-y divide-edge overflow-y-auto">
          <ActionForm operation="group" className="px-6 py-5" actions={<SubmitButton variant="secondary">Rename group</SubmitButton>}><input type="hidden" name="id" value={group.id} /><Field label="Group name"><Input name="name" defaultValue={group.name} required maxLength={200} /></Field></ActionForm>
          <WindowBody><h3 className="font-medium">Members</h3>{!inside.length && <p className="text-muted-foreground">Nobody yet.</p>}
            <ul className="grid gap-2">{inside.map(member => <li key={member.id}><ActionForm operation="membership" className="flex items-center gap-2" actions={<SubmitButton variant="ghost" size="sm" pending="Removing…" className="text-destructive" aria-label={`Remove ${member.name}`}>Remove</SubmitButton>}><input type="hidden" name="group_id" value={group.id} /><input type="hidden" name="user_id" value={member.id} /><input type="hidden" name="remove" value="yes" /><InitialsAvatar id={member.id} name={member.name} size="small" /><span className="min-w-0 flex-1">{member.name}</span></ActionForm></li>)}</ul>
            <ActionForm operation="membership" actions={<SubmitButton>Add to group</SubmitButton>}><input type="hidden" name="group_id" value={group.id} /><Field label="Add staff member"><Select name="user_id" required options={[{ value: '', label: 'Choose staff' }, ...contacts.filter(person => person.active && person.role !== 'customer' && !inside.some(member => member.id === person.id)).map(person => ({ value: person.id, label: person.name }))]} /></Field></ActionForm></WindowBody>
        </div></Modal>}</td>
        <td><span className="flex items-center gap-2"><span aria-hidden="true" className="flex -space-x-1.5 max-sm:hidden">{inside.slice(0, 5).map(member => <InitialsAvatar key={member.id} id={member.id} name={member.name} size="tiny" />)}</span>{inside.length} {inside.length === 1 ? 'member' : 'members'}</span></td></tr>;
    })}</tbody></TableFrame>;

  const bar = (text: string, button: ReactNode) => <div className="mb-3 flex min-h-9 flex-wrap items-center justify-between gap-3"><p className="max-w-2xl text-muted-foreground">{text}</p>{button}</div>;
  return <><PageHeading title="People & teams" description={admin ? 'Customers, staff and the groups they work in.' : 'You see your groups, their members and the people behind your tickets. Administrators make changes.'} />
    <PageTabs label="People and teams" initial={tab} tabs={[
      { value: 'people', label: 'People', count: contacts.length, content: <>{admin && bar('Creating a person sends no email.', <Modal drawer at="person" look="default" label="Add person" icon={plus} title="Add a person" description="Leave the password blank to share a private setup link from their record.">
        <ActionForm operation="contact" layout="window" actions={<SubmitButton pending="Adding…">Add person</SubmitButton>}>
          <Field label="Full name"><Input name="name" maxLength={200} required /></Field><Field label="Email"><Input name="email" type="email" maxLength={254} required /></Field>
          <Field label="Role"><Select name="role" options={[{ value: 'customer', label: 'Customer' }, { value: 'agent', label: 'Support agent' }, { value: 'manager', label: 'Support manager' }, { value: 'admin', label: 'Administrator' }]} /></Field>
          <Field label="Customer organization"><Select name="organization_id" options={[{ value: '', label: 'Individual contact / staff' }, ...organizations.map(org => ({ value: org.id, label: org.name }))]} /></Field>
          <Field label="Initial password (optional)" htmlFor="initial-password" hint="At least 12 characters."><SecretInput id="initial-password" name="password" autoComplete="new-password" minLength={12} maxLength={128} /></Field>
        </ActionForm></Modal>)}{people}</> },
      ...(admin ? [{ value: 'organizations', label: 'Organizations', count: organizations.length, content: <>{bar('Belonging to an organization never opens a ticket by itself. Share each ticket on its own page.', <Modal drawer at="organization" look="default" label="Add organization" icon={plus} title="Add an organization"><ActionForm operation="organization" layout="window" actions={<SubmitButton pending="Adding…">Add organization</SubmitButton>}><Field label="New organization"><Input name="name" maxLength={200} required /></Field></ActionForm></Modal>)}{orgs}</> }] : []),
      { value: 'groups', label: 'Groups', count: groups.length, content: <>{admin && bar('Agents and managers see the tickets of their groups. Tickets without a group are for administrators.', <Modal drawer at="group" look="default" label="Create group" icon={plus} title="Create a group"><ActionForm operation="group" layout="window" actions={<SubmitButton pending="Creating…">Create group</SubmitButton>}><Field label="New group"><Input name="name" maxLength={200} required /></Field></ActionForm></Modal>)}{teams}</> },
    ]} /></>;
}
