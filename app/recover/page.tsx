import { ActionForm, SubmitButton } from '../forms';
import { AuthFrame } from '../ui';
import { titled } from '../../lib/page-title.ts';

export const metadata = titled('Reset your password');
export default function Recover() {
  return <AuthFrame title="Reset your password" description="We’ll email you a link that works once.">
    <ActionForm operation="recover" layout="account" actions={<SubmitButton pending="Sending…">Send recovery link</SubmitButton>}>
      <div data-auth-field=""><label htmlFor="workspace">Business workspace</label><input id="workspace" name="workspace" autoComplete="organization" maxLength={63} autoCapitalize="none" spellCheck={false} required /></div>
      <div data-auth-field=""><label htmlFor="email">Email address</label><input id="email" name="email" type="email" autoComplete="email" maxLength={254} required /></div>
    </ActionForm>
  </AuthFrame>;
}
