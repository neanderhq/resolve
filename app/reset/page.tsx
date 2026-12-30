import { ResetForm } from '../forms';
import { AuthFrame } from '../ui';
import { titled } from '../../lib/page-title.ts';

export const metadata = titled('Choose a new password');
export default function Reset() {
  return <AuthFrame title="Choose a new password" description="Recovery links expire after 30 minutes."><ResetForm /></AuthFrame>;
}
