import { Building2, ChevronRight, Plus } from 'lucide-react';
import { GroupAvatar } from '@/components/house/group-avatar';
import { InitialsAvatar } from '@/components/house/initials-avatar';
import { Modal } from '@/components/ui/dialog';
import { Empty, SectionHeading } from '@/components/ui/display';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { SettingsSection } from '@/components/ui/settings';
import { admin } from '../../../lib/auth.ts';
import { directory } from '../../../lib/resolve.ts';
import { CsvImport } from '../../csv-import';
import { SavingText } from '../../saving-text';
import { FilterTable } from '../../filter-table';
import { ActionForm, SubmitButton } from '../../forms';
import { sessionToken, handlePageError } from '../../ui';
import { titled } from '../../../lib/page-title.ts';

export const metadata = titled('Organizations');
export default async function OrganizationsPage() {
  const { user, contacts, organizations } = await directory(await sessionToken()).then(data => { admin(data.user); return data; }).catch(handlePageError);
  const add = <Modal at="organization" look="default" label="Add organization" icon={<Plus aria-hidden="true" />} title="Add an organization"><ActionForm operation="organization" stay layout="window" actions={<SubmitButton pending="Adding…">Add organization</SubmitButton>}><Field label="Organization name"><Input name="name" maxLength={200} required /></Field></ActionForm></Modal>;
  return <SettingsSection title="Organizations" description="They keep customers together. Belonging to one never opens a ticket by itself: share each ticket on its own page." action={<><CsvImport actorId={user.id} label="Import organizations" kinds={['organizations']} />{add}</>}>
    <FilterTable label="Organizations" search="Search organizations" noun={['organization', 'organizations']} empty={<Empty icon={Building2} title="No organizations yet">Add one to keep its customers together.</Empty>}
      head={<tr><th>Name</th><th className="text-end">People</th><th className="w-12"><span className="sr-only">Open</span></th></tr>}
      rows={organizations.map(org => {
        const people = contacts.filter(person => person.organization_id === org.id);
        return { id: org.id, text: org.name, row: <tr key={org.id} data-row=""><td className="w-full"><div className="flex items-center gap-3"><GroupAvatar id={org.id} name={org.name} size="small" /><Modal drawer at={org.id} look="row" label={org.name} title={org.name}><div className="min-h-0 divide-y divide-edge overflow-y-auto">
          <section aria-label="Details"><SavingText operation="organization" name="name" label="Name" value={org.name} fields={{ id: org.id }} /></section>
          <section className="grid gap-3 px-6 py-5"><SectionHeading title="People" />{people.length ? <ul className="grid gap-3">{people.map(person => <li key={person.id} className="flex items-center gap-3"><InitialsAvatar id={person.id} name={person.name} size="small" /><span className="min-w-0"><span className="block">{person.name}</span><span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{person.email}</span></span></li>)}</ul> : <p className="text-muted-foreground">Nobody yet. Choose this organization on a customer’s record.</p>}</section>
        </div></Modal></div></td><td className="text-end tabular-nums">{people.length}</td><td><ChevronRight aria-hidden="true" className="ms-auto size-4 text-muted-foreground" /></td></tr> };
      })} />
  </SettingsSection>;
}
