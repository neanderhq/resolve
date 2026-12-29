import { ActionForm, SubmitButton } from '../forms';
import { AuthFrame } from '../ui';

export default function Recover() {
  return <AuthFrame title="Reset your password" description="We’ll email you a link that works once.">
    <ActionForm operation="recover" layout="account" actions={<SubmitButton pending="Sending…">Send recovery link</SubmitButton>}>
      <div data-auth-field=""><label htmlFor="workspace">Business workspace</label><input id="workspace" name="workspace" autoComplete="organization" placeholder="e.g. acme-support" maxLength={63} autoCapitalize="none" spellCheck={false} required /></div>
      <div data-auth-field=""><label htmlFor="email">Email address</label><input id="email" name="email" type="email" autoComplete="email" maxLength={254} required /></div>
    </ActionForm>
  </AuthFrame>;
}
