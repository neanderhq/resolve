import { SignIn } from '../ui';
import { titled } from '../../lib/page-title.ts';
export const dynamic = 'force-dynamic';
export const metadata = titled('Sign in');
export default async function Login({ searchParams }: { searchParams: Promise<{ reset?: string; session?: string }> }) {
  const params = await searchParams;
  return <SignIn reset={params.reset === 'done'} ended={params.session === 'ended'} />;
}
