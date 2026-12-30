import { SettingRow, SettingRows } from '@/components/house/setting-row';
import { SettingsSection } from '@/components/ui/settings';
import { serviceCheckManagement } from '../../../lib/resolve.ts';
import { SavingSelect } from '../../saving-select';
import { SavingText } from '../../saving-text';
import { handlePageError, sessionToken } from '../../ui';
import { titled } from '../../../lib/page-title.ts';

export const metadata = titled('Service check');
export default async function ServiceCheckSettings() {
  const { groups, settings } = await serviceCheckManagement(await sessionToken()).catch(handlePageError);
  const label = settings?.label ?? 'Service check', group = settings?.specialist_group_id ?? '';
  return <SettingsSection title="Service check" description="One question staff answer on a ticket, Passed or Failed. The first Failed sends the ticket to a specialist group and adds a private note.">
    <SettingRows>
      <SavingText operation="service-check-settings" name="label" label="Question" help="What staff read on the ticket." value={label} maxLength={80} fields={{ specialist_group_id: group }} />
      <SettingRow id="specialist" label="Specialist group" help="Who gets a ticket that failed. Without a group, the question does not appear."><SavingSelect operation="service-check-settings" name="specialist_group_id" label="Specialist group" value={group} fields={{ label }} options={[{ value: '', label: 'Off' }, ...groups.map(item => ({ value: item.id, label: item.name }))]} /></SettingRow>
    </SettingRows>
  </SettingsSection>;
}
