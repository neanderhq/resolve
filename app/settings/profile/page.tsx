import { InitialsAvatar } from '@/components/house/initials-avatar';
import { SettingRow, SettingRows } from '@/components/house/setting-row';
import { SettingsSection } from '@/components/ui/settings';
import { transaction } from '../../../lib/db.ts';
import { authorized } from '../../../lib/resolve.ts';
import { SavingText } from '../../saving-text';
import { roleLabel } from '../../status';
import { handlePageError, sessionToken } from '../../ui';

export default async function ProfilePage() {
  const session = await sessionToken();
  const user = await transaction(client => authorized(client, session)).catch(handlePageError);
  const admin = user.role === 'admin';
  return <SettingsSection title="Profile" description="How you appear to the people you talk to.">
    <SettingRows>
      <SettingRow id="picture" label="Picture" help="Made from your name."><InitialsAvatar id={user.id} name={user.name} /></SettingRow>
      {admin ? <SavingText operation="update-contact" name="name" label="Name" help="Shown on your replies." value={user.name} fields={{ id: user.id }} />
        : <SettingRow id="name" label="Name" help="Shown on your replies. An administrator can change it.">{user.name}</SettingRow>}
      <SettingRow id="email" label="Email" help="You sign in with this address.">{user.email}</SettingRow>
      <SettingRow id="role" label="Role">{roleLabel(user.role)}</SettingRow>
      <SettingRow id="workspace" label="Workspace" help="You enter its short name when you sign in.">{user.business_name} · {user.slug}</SettingRow>
    </SettingRows>
  </SettingsSection>;
}
