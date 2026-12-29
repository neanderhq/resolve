import { InitialsAvatar } from '@/components/house/initials-avatar';
import { SettingRow, SettingRows, SettingsSection } from '@/components/ui/settings';
import { transaction } from '../../../lib/db.ts';
import { authorized } from '../../../lib/resolve.ts';
import { EditLine } from '../../edit-line';
import { roleLabel } from '../../status';
import { handlePageError, sessionToken } from '../../ui';

export default async function ProfilePage() {
  const session = await sessionToken();
  const user = await transaction(client => authorized(client, session)).catch(handlePageError);
  const admin = user.role === 'admin';
  return <SettingsSection title="Profile" description="How you appear to the people you talk to.">
    <SettingRows>
      <SettingRow label="Picture" help="Made from your name."><InitialsAvatar id={user.id} name={user.name} /></SettingRow>
      <SettingRow label="Name" help={admin ? 'Shown on your replies.' : 'Shown on your replies. An administrator can change it.'}>{admin ? <EditLine operation="update-contact" name="name" label="name" value={user.name} fields={{ id: user.id }} /> : <p className="[overflow-wrap:anywhere]">{user.name}</p>}</SettingRow>
      <SettingRow label="Email" help="You sign in with this address."><p className="[overflow-wrap:anywhere]">{user.email}</p></SettingRow>
      <SettingRow label="Role"><p>{roleLabel(user.role)}</p></SettingRow>
      <SettingRow label="Workspace" help="You enter its short name when you sign in."><p className="[overflow-wrap:anywhere]">{user.business_name} · {user.slug}</p></SettingRow>
    </SettingRows>
  </SettingsSection>;
}
