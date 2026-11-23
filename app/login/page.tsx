import { SignIn } from '../ui';
export const dynamic = 'force-dynamic';
export default async function Login({ searchParams }: { searchParams: Promise<{ reset?: string; session?: string }> }) {
  const params = await searchParams;
  return <SignIn reset={params.reset === 'done'} ended={params.session === 'ended'} />;
}
