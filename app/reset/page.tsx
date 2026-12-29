import { ResetForm } from '../forms';
import { AuthFrame } from '../ui';

export default function Reset() {
  return <AuthFrame title="Choose a new password" description="Recovery links expire after 30 minutes."><ResetForm /></AuthFrame>;
}
