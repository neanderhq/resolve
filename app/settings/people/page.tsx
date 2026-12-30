import Link from 'next/link';
import { ChevronRight, Plus, Users } from 'lucide-react';
import { InitialsAvatar } from '@/components/house/initials-avatar';
import { SettingRow } from '@/components/house/setting-row';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Badge, Empty, type Tone } from '@/components/ui/display';
import { SettingsSection } from '@/components/ui/settings';
import { directory, type Contact } from '../../../lib/resolve.ts';
import { CsvImport } from '../../csv-import';
import { FilterTable } from '../../filter-table';
import { ActionForm, ConfirmSubmit, InviteForm, SubmitButton } from '../../forms';
import { PersonForm, RoleForm } from '../../person-form';
import { SavingSelect } from '../../saving-select';
import { SavingText } from '../../saving-text';
import { amount, roleLabel } from '../../status';
import { sessionToken, handlePageError } from '../../ui';
import { titled } from '../../../lib/page-title.ts';

const roles = ['customer', 'agent', 'manager', 'admin'].map(value => ({ value, label: roleLabel(value) }));

/** Whether somebody can sign in, for the list and its filter. */
function standing(person: Contact): [string, Tone, string] {
  if (!person.active) return ['inactive', 'neutral', 'Inactive'];
  if (!person.can_invite) return ['active', 'success', 'Active'];
  if (!person.invite) return ['none', 'neutral', 'No sign-in yet'];
  return ['invited', person.invite === 'failed' ? 'critical' : 'warning', { failed: 'Invitation not sent', over: 'Invitation expired' }[person.invite as string] ?? 'Invited'];
}

export const metadata = titled('People');
export default async function PeoplePage() {
  const { user, contacts, organizations, work, emailInvites } = await directory(await sessionToken()).catch(handlePageError);
  const admin = user.role === 'admin', orgs = organizations.map(org => ({ value: org.id, label: org.name }));
  const held = (id: string) => { const { tickets, articles } = work[id] ?? { tickets: 0, articles: 0 }; return [tickets && amount(tickets, 'ticket'), articles && amount(articles, 'article')].filter(Boolean).join(' and '); };
  return <SettingsSection title="People" description={admin ? 'Your team and your customers, and what each of them may do.' : 'The people of your groups and behind your tickets. An administrator makes changes.'}
    action={admin && <><CsvImport actorId={user.id} label="Import people" kinds={['contacts', 'staff']} />
      <Modal drawer at="person" look="default" label="Add person" icon={<Plus aria-hidden="true" />} title="Add a person" description="A colleague or a customer.">
        <PersonForm organizations={orgs} byEmail={emailInvites} /></Modal></>}>
    <FilterTable label="People" search="Search people" noun={['person', 'people']} empty={<Empty icon={Users} title="Nobody here yet">The people you work with appear here.</Empty>}
      filters={[{ key: 'status', label: 'Status', any: 'All statuses', options: [{ value: 'active', label: 'Active' }, ...(admin ? [{ value: 'invited', label: 'Invited' }, { value: 'none', label: 'No sign-in yet' }] : []), { value: 'inactive', label: 'Inactive' }] }, { key: 'role', label: 'Role', any: 'All roles', options: roles }]}
      head={<tr><th>Name</th><th className="max-md:hidden">Organization</th><th className="max-sm:hidden">Role</th><th className="max-sm:hidden">Status</th>{admin && <th className="w-12"><span className="sr-only">Open</span></th>}</tr>}
      rows={contacts.map(person => ({ id: person.id, text: `${person.name} ${person.email} ${person.organization ?? ''}`, facets: { role: person.role, status: standing(person)[0] }, row: <tr key={person.id} data-row={admin ? '' : undefined} data-person={person.id}>
        <td><div className="flex min-w-0 items-center gap-3"><InitialsAvatar id={person.id} name={person.name} size="small" /><div className="min-w-0">
          {!admin ? <p className="font-medium">{person.name}</p> : <Modal drawer at={person.id} look="row" label={person.name} title={person.name} description={person.email}>
            <div className="min-h-0 divide-y divide-edge overflow-y-auto">
              <section aria-label="Details">
                <SavingText operation="update-contact" name="name" label="Name" value={person.name} fields={{ id: person.id, organization_id: person.organization_id ?? '' }} />
                <SettingRow id={`email-${person.id}`} label="Email">{person.email}</SettingRow>
                <SettingRow id={`role-${person.id}`} label="Role"><span className="flex items-center gap-3">{roleLabel(person.role)}{person.role !== 'customer' && person.active && <Modal look="link" label="Change" ariaLabel={`Change the role of ${person.name}`} title={`Role of ${person.name}`} description="Every change is kept under Activity."><RoleForm id={person.id} name={person.name} role={person.role} self={person.id === user.id} loose={work[person.id]?.loose ?? 0} /></Modal>}</span></SettingRow>
                {person.role === 'customer' && <SettingRow id={`organization-${person.id}`} label="Organization" help="Existing tickets keep the organization they were sent for."><SavingSelect operation="update-contact" name="organization_id" label="Organization" value={person.organization_id ?? ''} fields={{ id: person.id, name: person.name }} options={[{ value: '', label: 'None' }, ...orgs]} /></SettingRow>}
              </section>
              {person.active && person.id !== user.id && <>{person.can_invite && <InviteForm userId={person.id} state={person.invite} byEmail={emailInvites} />}
                {held(person.id) ? <section aria-label="Deactivate" className="grid justify-items-start gap-4 px-6 py-5"><p className="text-muted-foreground">{person.name} still has {held(person.id)}. Hand them over first; the account is turned off in the same step.</p>
                  <Button variant="secondary" asChild><Link href={`/settings/departing?from=${person.id}`}>Hand over and deactivate</Link></Button></section>
                : <ActionForm operation="deactivate-contact" stay done="Account deactivated" className="px-6 py-5"><input type="hidden" name="id" value={person.id} />
                  <p className="text-muted-foreground">Turns the account off. No record is deleted, and you can activate it again.</p>
                  <ConfirmSubmit label="Deactivate account" pending="Deactivating…" title={`Deactivate ${person.name}?`}>
                    <p>{person.name} is signed out at once and cannot sign in. Setup and password links stop working.</p><p>{person.role === 'customer' ? 'Their tickets and messages stay.' : 'They hold no tickets or articles, so nothing moves.'}</p></ConfirmSubmit></ActionForm>}</>}
              {!person.active && <ActionForm operation="activate-contact" stay done="Account activated" className="px-6 py-5" actions={<SubmitButton variant="secondary" pending="Activating…">Activate account</SubmitButton>}><input type="hidden" name="id" value={person.id} />
                <p className="text-muted-foreground">This account is off. Activating lets {person.name} sign in again with the same password and history. Old sessions and links stay ended.{person.role !== 'customer' && ' Check their groups afterwards.'}</p></ActionForm>}
            </div></Modal>}
          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{person.email}<span className="sm:hidden"> · {roleLabel(person.role)}</span></p><div className="mt-2 sm:hidden"><Badge tone={standing(person)[1]}>{standing(person)[2]}</Badge></div></div></div></td>
        <td className="max-md:hidden">{person.organization || <span className="text-muted-foreground">None</span>}</td><td className="whitespace-nowrap max-sm:hidden">{roleLabel(person.role)}</td><td className="max-sm:hidden"><Badge tone={standing(person)[1]}>{standing(person)[2]}</Badge></td>
        {admin && <td><ChevronRight aria-hidden="true" className="ms-auto size-4 text-muted-foreground" /></td>}
      </tr> }))} />
  </SettingsSection>;
}
