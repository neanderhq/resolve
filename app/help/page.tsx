import Link from 'next/link';
import { AuthFrame } from '@/components/house/auth';

export default function HelpLandingPage() {
  return <AuthFrame title="Find your help centre" description="Enter the workspace of your support team. Public articles need no account." footer={<Link href="/login">Sign in for customer articles</Link>}>
    <form action="/help/open" method="get" data-auth-form="">
      <div data-auth-field=""><label htmlFor="workspace">Business workspace</label><input id="workspace" name="workspace" required pattern="[a-z0-9][a-z0-9\-]{1,62}" maxLength={63} placeholder="e.g. acme-support" autoCapitalize="none" spellCheck={false} /></div>
      <button data-action="primary">Open help centre</button>
    </form>
  </AuthFrame>;
}
