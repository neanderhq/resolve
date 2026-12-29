import { ResetForm } from '../forms';
import { AuthFrame } from '../ui';

export default function Accept() {
  return <AuthFrame title="Accept your Neander Customer Help Desk invitation" description="Set your password to activate your account. The link works once and expires after 30 minutes.">
    <ResetForm invitation />
  </AuthFrame>;
}
