import { notFound } from 'next/navigation';
import { SettingRow, SettingRows } from '@/components/house/setting-row';
import { SettingsSection } from '@/components/ui/settings';
import { logoAddress } from '../../../lib/company.ts';
import { transaction } from '../../../lib/db.ts';
import { authorized } from '../../../lib/resolve.ts';
import { LogoField } from '../../logo-field';
import { SavingText } from '../../saving-text';
import { handlePageError, sessionToken } from '../../ui';
import { titled } from '../../../lib/page-title.ts';

export const metadata = titled('Company');
export default async function CompanyPage() {
  const session = await sessionToken(), user = await transaction(client => authorized(client, session)).catch(handlePageError);
  if (user.role !== 'admin') notFound();
  return <SettingsSection title="Company" description="How your company appears to customers and to your team.">
    <SettingRows>
      <SavingText operation="company-name" name="name" label="Company name" help="Shown in the app, in the help centre and in every email." value={user.business_name} />
      <LogoField name={user.business_name} logo={logoAddress(user.logo)} />
      <SettingRow id="workspace" label="Help centre address" help="The last part of the address of your help centre. It cannot be changed.">{user.slug}</SettingRow>
    </SettingRows>
  </SettingsSection>;
}
