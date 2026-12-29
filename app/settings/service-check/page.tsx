import { SettingRow, SettingRows, SettingsSection } from '@/components/ui/settings';
import { serviceCheckManagement } from '../../../lib/resolve.ts';
import { EditLine } from '../../edit-line';
import { SavingSelect } from '../../saving-select';
import { handlePageError, sessionToken } from '../../ui';

export default async function ServiceCheckSettings() {
  const { groups, settings } = await serviceCheckManagement(await sessionToken()).catch(handlePageError);
  const label = settings?.label ?? 'Service check', group = settings?.specialist_group_id ?? '';
  return <SettingsSection title="Service check" description="One question staff answer on a ticket, Passed or Failed. The first Failed sends the ticket to a specialist group and adds a private note.">
    <SettingRows>
      <SettingRow label="Question" help="What staff read on the ticket."><EditLine operation="service-check-settings" name="label" label="question" value={label} maxLength={80} fields={{ specialist_group_id: group }} /></SettingRow>
      <SettingRow label="Specialist group" help="Who gets a ticket that failed. Without a group, the question does not appear."><SavingSelect operation="service-check-settings" name="specialist_group_id" label="Specialist group" value={group} fields={{ label }} options={[{ value: '', label: 'Off' }, ...groups.map(item => ({ value: item.id, label: item.name }))]} /></SettingRow>
    </SettingRows>
  </SettingsSection>;
}
