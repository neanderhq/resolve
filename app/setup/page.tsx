import { firstSetupAvailable } from '../../lib/auth.ts';
import { ActionForm } from '../forms';
import { AuthFrame } from '../ui';

export const dynamic = 'force-dynamic';

export default async function Setup() {
  if (!await firstSetupAvailable()) {
    return <AuthFrame title="Setup unavailable" description="Sign in to an existing workspace or ask your project owner to configure setup for a fresh installation." />;
  }
  return <AuthFrame title="Set up your support workspace" description="Create the first administrator account using the setup key from your project owner.">
    <ActionForm operation="setup">
      <label>Setup key<input name="setup_key" type="password" autoComplete="off" maxLength={128} required /></label>
      <label>Business name<input name="business" autoComplete="organization" maxLength={200} required /></label>
      <label>Workspace ID<input name="workspace" placeholder="e.g. cedar-support" minLength={2} maxLength={63} required /></label>
      <label>Your name<input name="name" autoComplete="name" maxLength={200} required /></label>
      <label>Email address<input name="email" type="email" autoComplete="username" maxLength={254} required /></label>
      <label>Password<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /></label>
      <button className="primary">Create workspace</button>
    </ActionForm>
  </AuthFrame>;
}
