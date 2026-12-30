import { ActionForm, SubmitButton } from '../forms';
import { AuthFrame, WorkspaceField } from '../ui';
import { titled } from '../../lib/page-title.ts';

export const metadata = titled('Reset your password');
export const dynamic = 'force-dynamic';
export default function Recover() {
  return <AuthFrame title="Reset your password" description="We’ll email you a link that works once.">
    <ActionForm operation="recover" layout="account" actions={<SubmitButton pending="Sending…">Send recovery link</SubmitButton>}>
      <WorkspaceField />
      <div data-auth-field=""><label htmlFor="email">Email address</label><input id="email" name="email" type="email" autoComplete="username" maxLength={254} required /></div>
    </ActionForm>
  </AuthFrame>;
}
