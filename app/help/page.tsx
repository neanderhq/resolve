import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AuthFrame } from '@/components/house/auth';
import { openHelp } from '../../lib/knowledge.ts';
import { titled } from '../../lib/page-title.ts';

export const metadata = titled('Find your help centre');
export const dynamic = 'force-dynamic';
export default async function HelpLandingPage() {
  const { slug, several } = await openHelp().catch(() => ({ slug: null, several: false }));
  if (slug) redirect(`/help/${slug}`);
  if (!several) return <AuthFrame title="Find your help centre" description="There are no public articles yet. Customers find their articles after they sign in." footer="Need help? Ask your support team." options={<Link data-action="secondary" href="/login">Sign in</Link>}>{null}</AuthFrame>;
  return <AuthFrame title="Find your help centre" description="Enter the workspace of your support team. Public articles need no account." footer={<Link href="/login">Sign in for customer articles</Link>}>
    <form action="/help/open" method="get" data-auth-form="">
      <div data-auth-field=""><label htmlFor="workspace">Business workspace</label><input id="workspace" name="workspace" required pattern="[a-z0-9][a-z0-9\-]{1,62}" maxLength={63} autoCapitalize="none" spellCheck={false} /></div>
      <button data-action="primary">Open help centre</button>
    </form>
  </AuthFrame>;
}
