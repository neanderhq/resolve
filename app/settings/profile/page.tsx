import { InitialsAvatar } from '@/components/house/initials-avatar';
import { SettingRow, SettingRows } from '@/components/house/setting-row';
import { SettingsSection } from '@/components/ui/settings';
import { transaction } from '../../../lib/db.ts';
import { noticeChoices } from '../../../lib/mail-review.ts';
import { authorized } from '../../../lib/resolve.ts';
import { SavingSelect } from '../../saving-select';
import { SavingText } from '../../saving-text';
import { roleLabel } from '../../status';
import { handlePageError, sessionToken } from '../../ui';

const choices = [
  ['new', 'New tickets', 'A ticket came in for your group. Administrators also hear of tickets without a group.'],
  ['assigned', 'Assigned to me', 'Somebody gave you a ticket.'],
  ['answered', 'Customer answers', 'A customer wrote again on your ticket, or on one of your group that nobody has.'],
] as const;

export default async function ProfilePage() {
  const session = await sessionToken();
  const { user, muted } = await transaction(async client => {
    const user = await authorized(client, session);
    return { user, muted: await noticeChoices(client, user) };
  }).catch(handlePageError);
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
    {user.role !== 'customer' && <section aria-labelledby="email-news" className="mt-8">
      <h3 id="email-news" className="text-base font-semibold">Emails to me</h3>
      <p className="mt-1 mb-3 text-muted-foreground">They name the ticket and link to it. Only you can change these.</p>
      <SettingRows>{choices.map(([kind, label, help]) => <SettingRow key={kind} id={`mail-${kind}`} label={label} help={help}>
        <SavingSelect operation="mail-choice" name="on" label={label} value={muted.includes(kind) ? 'no' : 'yes'} fields={{ kind }} options={[{ value: 'yes', label: 'On' }, { value: 'no', label: 'Off' }]} /></SettingRow>)}</SettingRows>
    </section>}
  </SettingsSection>;
}
