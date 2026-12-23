import Link from 'next/link';
import { serviceCheckManagement } from '../../../lib/resolve.ts';
import { ActionForm } from '../../forms';
import { Shell, handlePageError, sessionToken } from '../../ui';

export default async function ServiceCheckSettings() {
  const { user, groups, settings } = await serviceCheckManagement(await sessionToken()).catch(handlePageError);
  return <Shell user={user} active="manage">
    <Link href="/manage">← People &amp; teams</Link>
    <h1>Staff service check</h1>
    <section className="panel">
      <p>When staff first record Failed, Neander Customer Help Desk routes the ticket to the specialist group and adds a private note. Passed leaves the ticket in its current group.</p>
      <ActionForm operation="service-check-settings">
        <label>Field label<input name="label" maxLength={80} defaultValue={settings?.label ?? 'Service check'} required /></label>
        <label>Specialist group<select name="specialist_group_id" defaultValue={settings?.specialist_group_id ?? ''}>
          <option value="">Disable service check</option>
          {groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
        </select></label>
        <button className="secondary">Save service check settings</button>
      </ActionForm>
    </section>
  </Shell>;
}
