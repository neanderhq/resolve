import { InitialsAvatar } from '@/components/house/initials-avatar';
import { SettingRow, SettingRows } from '@/components/house/setting-row';
import { SecretInput } from '@/components/house/secret-input';
import { Modal } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { SettingsSection } from '@/components/ui/settings';
import { transaction } from '../../../lib/db.ts';
import { noticeChoices } from '../../../lib/mail-review.ts';
import { authorized } from '../../../lib/resolve.ts';
import { ActionForm, SubmitButton } from '../../forms';
import { SavingSwitch } from '../../saving-switch';
import { SavingText } from '../../saving-text';
import { roleLabel } from '../../status';
import { handlePageError, sessionToken } from '../../ui';
import { titled } from '../../../lib/page-title.ts';

const choices = [
  ['new', 'New tickets', 'A ticket came in for your group. Administrators also hear of tickets without a group.'],
  ['assigned', 'Assigned to me', 'Somebody gave you a ticket.'],
  ['answered', 'Customer answers', 'A customer wrote again on your ticket, or on one of your group that nobody has.'],
] as const;

export const metadata = titled('Profile');
export default async function ProfilePage() {
  const session = await sessionToken();
  const { user, muted } = await transaction(async client => {
    const user = await authorized(client, session);
    return { user, muted: await noticeChoices(client, user) };
  }).catch(handlePageError);
  return <SettingsSection title="Profile" description="How you appear to the people you talk to.">
    <SettingRows>
      <SettingRow id="picture" label="Picture" help="Made from your name."><InitialsAvatar id={user.id} name={user.name} /></SettingRow>
      <SavingText operation="own-name" name="name" label="Name" help="Shown on your replies." value={user.name} />
      <SettingRow id="email" label="Email" help="You sign in with this address.">{user.email}</SettingRow>
      <SettingRow id="password" label="Password" help="Changing it signs you out on every other device."><Modal label="Change password" title="Change password">
        <ActionForm operation="own-password" stay layout="window" done="Password changed" actions={<SubmitButton>Change password</SubmitButton>}>
          <input type="hidden" name="username" autoComplete="username" value={user.email} />
          <Field label="Current password" htmlFor="current-password"><SecretInput id="current-password" name="current" autoComplete="current-password" maxLength={128} required what="current password" /></Field>
          <Field label="New password" htmlFor="new-password" hint="At least 12 characters."><SecretInput id="new-password" name="password" autoComplete="new-password" minLength={12} maxLength={128} required what="new password" /></Field>
        </ActionForm></Modal></SettingRow>
      <SettingRow id="role" label="Role">{roleLabel(user.role)}</SettingRow>
      <SettingRow id="workspace" label="Workspace" help="You enter its short name when you sign in.">{user.business_name} · {user.slug}</SettingRow>
    </SettingRows>
    {user.role !== 'customer' && <section aria-labelledby="email-news" className="mt-8">
      <h3 id="email-news" className="text-base font-semibold">Emails to me</h3>
      <p className="mt-1 mb-3 text-muted-foreground">They name the ticket and link to it. Only you can change these.</p>
      <SettingRows>{choices.map(([kind, label, help]) => <SavingSwitch key={kind} id={`mail-${kind}`} operation="mail-choice" name="on" label={label} help={help} on={!muted.includes(kind)} fields={{ kind }} />)}</SettingRows>
    </section>}
  </SettingsSection>;
}
