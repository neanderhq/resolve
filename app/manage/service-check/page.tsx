import { PageHeading } from '@/components/house/app-shell';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { serviceCheckManagement } from '../../../lib/resolve.ts';
import { ActionForm, SubmitButton } from '../../forms';
import { handlePageError, sessionToken } from '../../ui';

export default async function ServiceCheckSettings() {
  const { groups, settings } = await serviceCheckManagement(await sessionToken()).catch(handlePageError);
  return <div className="mx-auto w-full max-w-3xl">
    <PageHeading title="Staff service check" description="One question staff answer on a ticket. The first Failed answer sends the ticket to a specialist group and adds a private note. Passed leaves it where it is." />
    <section data-panel="" className="p-6 max-sm:p-4">
      <ActionForm operation="service-check-settings" actions={<SubmitButton>Save service check settings</SubmitButton>}>
        <Field label="Field label"><Input name="label" maxLength={80} defaultValue={settings?.label ?? 'Service check'} required /></Field>
        <Field label="Specialist group" hint="Without a group, the check does not appear on tickets."><Select name="specialist_group_id" defaultValue={settings?.specialist_group_id ?? ''}>
          <option value="">Disable service check</option>
          {groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
        </Select></Field>
      </ActionForm>
    </section>
  </div>;
}
