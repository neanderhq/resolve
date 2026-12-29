import Link from 'next/link';
import { Fold } from '@/components/ui/display';
import { Field, FieldRow } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import { SettingsSection } from '@/components/ui/settings';
import { operationsData } from '../../../lib/operations.ts';
import { ActionForm, SubmitButton } from '../../forms';
import { handlePageError, sessionToken } from '../../ui';

export default async function DepartingPage() {
  const { user, people } = await operationsData(await sessionToken()).catch(handlePageError);
  return <SettingsSection title="Departing staff" description="Hands every ticket and article to somebody else, then turns the account off and signs it out. History stays.">
    <div data-panel="" className="divide-y divide-edge">
      <ActionForm operation="ops-depart" stay className="p-6 max-sm:p-4" actions={<SubmitButton variant="destructive" pending="Handing over…">Hand over and deactivate</SubmitButton>}><input type="hidden" name="actor_id" value={user.id} /><FieldRow>
        <Field label="Who leaves"><Select name="source_id" required options={[{ value: '', label: 'Choose staff' }, ...people.filter(person => person.id !== user.id).map(person => ({ value: person.id, label: person.name }))]} /></Field>
        <Field label="Who takes over"><Select name="replacement_id" required options={[{ value: '', label: 'Choose staff' }, ...people.map(person => ({ value: person.id, label: person.name }))]} /></Field></FieldRow>
        <p className="text-xs text-muted-foreground">Whoever takes over must be in all the same groups. Tickets without a group need an administrator.</p></ActionForm>
      <Fold title="If an administrator cannot sign in"><p className="text-muted-foreground">Use <Link data-text-link="" href="/recover">password recovery</Link>. It needs working email, the link lasts 30 minutes, and older sessions end. There is no default password and no way around it. Without email or an active administrator, follow the recovery steps in the handover guide. Never run the first setup again.</p></Fold>
    </div>
  </SettingsSection>;
}
