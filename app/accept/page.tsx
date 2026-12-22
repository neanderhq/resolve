import { ResetForm } from '../forms';
import { AuthFrame } from '../ui';

export default function Accept() {
  return <AuthFrame title="Accept your Neander Support Desk invitation" description="Set your password to activate your invited account. The link expires in 30 minutes and can only be used once.">
    <ResetForm invitation />
  </AuthFrame>;
}
