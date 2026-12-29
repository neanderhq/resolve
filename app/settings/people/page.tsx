import Link from 'next/link';
import { ChevronRight, Plus, Users } from 'lucide-react';
import { InitialsAvatar } from '@/components/house/initials-avatar';
import { SettingRow } from '@/components/house/setting-row';
import { SecretInput } from '@/components/house/secret-input';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Badge, Empty } from '@/components/ui/display';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { SettingsSection } from '@/components/ui/settings';
import { directory } from '../../../lib/resolve.ts';
import { CsvImport } from '../../csv-import';
import { FilterTable } from '../../filter-table';
import { ActionForm, ConfirmSubmit, InviteForm, SubmitButton } from '../../forms';
import { SavingSelect } from '../../saving-select';
import { SavingText } from '../../saving-text';
import { amount, roleLabel } from '../../status';
import { sessionToken, handlePageError } from '../../ui';

const roles = ['customer', 'agent', 'manager', 'admin'].map(value => ({ value, label: roleLabel(value) }));

export default async function PeoplePage() {
  const { user, contacts, organizations, work } = await directory(await sessionToken()).catch(handlePageError);
  const admin = user.role === 'admin', orgs = organizations.map(org => ({ value: org.id, label: org.name }));
  const held = (id: string) => { const { tickets, articles } = work[id] ?? { tickets: 0, articles: 0 }; return [tickets && amount(tickets, 'ticket'), articles && amount(articles, 'article')].filter(Boolean).join(' and '); };
  return <SettingsSection title="People" description={admin ? 'Customers and staff who can sign in. Adding somebody sends no email.' : 'The people of your groups and behind your tickets. An administrator makes changes.'}
    action={admin && <><CsvImport actorId={user.id} label="Import people" kinds={['contacts', 'staff']} />
      <Modal drawer at="person" look="default" label="Add person" icon={<Plus aria-hidden="true" />} title="Add a person" description="Leave the password blank to share a private setup link from their record.">
        <ActionForm operation="contact" stay layout="window" actions={<SubmitButton pending="Adding…">Add person</SubmitButton>}>
          <Field label="Full name"><Input name="name" maxLength={200} required /></Field><Field label="Email"><Input name="email" type="email" maxLength={254} required /></Field>
          <Field label="Role"><Select name="role" options={roles} /></Field>
          <Field label="Customer organization" hint="Only for customers."><Select name="organization_id" options={[{ value: '', label: 'None' }, ...orgs]} /></Field>
          <Field label="Initial password (optional)" htmlFor="initial-password" hint="At least 12 characters."><SecretInput id="initial-password" name="password" autoComplete="new-password" minLength={12} maxLength={128} /></Field>
        </ActionForm></Modal></>}>
    <FilterTable label="People" search="Search people" noun={['person', 'people']} empty={<Empty icon={Users} title="Nobody here yet">The people you work with appear here.</Empty>}
      filters={[{ key: 'status', label: 'Status', any: 'All statuses', options: [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }] }, { key: 'role', label: 'Role', any: 'All roles', options: roles }]}
      head={<tr><th>Name</th><th className="max-md:hidden">Organization</th><th className="max-sm:hidden">Role</th><th className="max-sm:hidden">Status</th>{admin && <th className="w-12"><span className="sr-only">Open</span></th>}</tr>}
      rows={contacts.map(person => ({ id: person.id, text: `${person.name} ${person.email} ${person.organization ?? ''}`, facets: { role: person.role, status: person.active ? 'active' : 'inactive' }, row: <tr key={person.id} data-row={admin ? '' : undefined} data-person={person.id}>
        <td><div className="flex min-w-0 items-center gap-3"><InitialsAvatar id={person.id} name={person.name} size="small" /><div className="min-w-0">
          {!admin ? <p className="font-medium">{person.name}</p> : <Modal drawer at={person.id} look="row" label={person.name} title={person.name} description={person.email}>
            <div className="min-h-0 divide-y divide-edge overflow-y-auto">
              <section aria-label="Details">
                <SavingText operation="update-contact" name="name" label="Name" value={person.name} fields={{ id: person.id, organization_id: person.organization_id ?? '' }} />
                <SettingRow id={`email-${person.id}`} label="Email">{person.email}</SettingRow>
                <SettingRow id={`role-${person.id}`} label="Role">{roleLabel(person.role)}</SettingRow>
                {person.role === 'customer' && <SettingRow id={`organization-${person.id}`} label="Organization" help="Existing tickets keep the organization they were sent for."><SavingSelect operation="update-contact" name="organization_id" label="Organization" value={person.organization_id ?? ''} fields={{ id: person.id, name: person.name }} options={[{ value: '', label: 'None' }, ...orgs]} /></SettingRow>}
              </section>
              {person.active && person.id !== user.id && <>{person.can_invite && <InviteForm userId={person.id} />}
                {held(person.id) ? <section aria-label="Deactivate" className="grid justify-items-start gap-4 px-6 py-5"><p className="text-muted-foreground">{person.name} still has {held(person.id)}. Hand them over first; the account is turned off in the same step.</p>
                  <Button variant="secondary" asChild><Link href={`/settings/departing?from=${person.id}`}>Hand over and deactivate</Link></Button></section>
                : <ActionForm operation="deactivate-contact" stay done="Account deactivated" className="px-6 py-5"><input type="hidden" name="id" value={person.id} />
                  <p className="text-muted-foreground">Turns the account off. No record is deleted, and you can activate it again.</p>
                  <ConfirmSubmit label="Deactivate account" pending="Deactivating…" title={`Deactivate ${person.name}?`}>
                    <p>{person.name} is signed out at once and cannot sign in. Setup and password links stop working.</p><p>{person.role === 'customer' ? 'Their tickets and messages stay.' : 'They hold no tickets or articles, so nothing moves.'}</p></ConfirmSubmit></ActionForm>}</>}
              {!person.active && <ActionForm operation="activate-contact" stay done="Account activated" className="px-6 py-5" actions={<SubmitButton variant="secondary" pending="Activating…">Activate account</SubmitButton>}><input type="hidden" name="id" value={person.id} />
                <p className="text-muted-foreground">This account is off. Activating lets {person.name} sign in again with the same password and history. Old sessions and links stay ended.{person.role !== 'customer' && ' Check their groups afterwards.'}</p></ActionForm>}
            </div></Modal>}
          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{person.email}<span className="sm:hidden"> · {roleLabel(person.role)}</span></p><div className="mt-2 sm:hidden"><Badge tone={person.active ? 'success' : 'neutral'}>{person.active ? 'Active' : 'Inactive'}</Badge></div></div></div></td>
        <td className="max-md:hidden">{person.organization || <span className="text-muted-foreground">None</span>}</td><td className="whitespace-nowrap max-sm:hidden">{roleLabel(person.role)}</td><td className="max-sm:hidden"><Badge tone={person.active ? 'success' : 'neutral'}>{person.active ? 'Active' : 'Inactive'}</Badge></td>
        {admin && <td><ChevronRight aria-hidden="true" className="ms-auto size-4 text-muted-foreground" /></td>}
      </tr> }))} />
  </SettingsSection>;
}
