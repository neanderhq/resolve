import { ResetForm } from '../forms';
import { AuthFrame } from '../ui';

export default function Accept() {
  return <AuthFrame title="Welcome" description="Choose a password to join. You are signed in right after.">
    <ResetForm invitation />
  </AuthFrame>;
}
