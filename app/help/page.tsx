import Link from 'next/link';
import { AuthFrame } from '@/components/house/auth';
import { titled } from '../../lib/page-title.ts';

export const metadata = titled('Find your help centre');
export default function HelpLandingPage() {
  return <AuthFrame title="Find your help centre" description="Enter the workspace of your support team. Public articles need no account." footer={<Link href="/login">Sign in for customer articles</Link>}>
    <form action="/help/open" method="get" data-auth-form="">
      <div data-auth-field=""><label htmlFor="workspace">Business workspace</label><input id="workspace" name="workspace" required pattern="[a-z0-9][a-z0-9\-]{1,62}" maxLength={63} autoCapitalize="none" spellCheck={false} /></div>
      <button data-action="primary">Open help centre</button>
    </form>
  </AuthFrame>;
}
