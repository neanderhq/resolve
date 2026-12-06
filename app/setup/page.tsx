import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
      <div className="account-field">
        <Label htmlFor="setup-key">Setup key</Label>
        <Input id="setup-key" name="setup_key" type="password" autoComplete="off" maxLength={128} required />
      </div>
      <div className="account-field">
        <Label htmlFor="setup-business">Business name</Label>
        <Input id="setup-business" name="business" autoComplete="organization" maxLength={200} required />
      </div>
      <div className="account-field">
        <Label htmlFor="setup-workspace">Workspace ID</Label>
        <Input id="setup-workspace" name="workspace" placeholder="e.g. cedar-support" minLength={2} maxLength={63} required />
      </div>
      <div className="account-field">
        <Label htmlFor="setup-name">Your name</Label>
        <Input id="setup-name" name="name" autoComplete="name" maxLength={200} required />
      </div>
      <div className="account-field">
        <Label htmlFor="setup-email">Email address</Label>
        <Input id="setup-email" name="email" type="email" autoComplete="username" maxLength={254} required />
      </div>
      <div className="account-field">
        <Label htmlFor="setup-password">Password</Label>
        <Input id="setup-password" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required />
      </div>
      <Button type="submit" className="min-h-11 px-5">Create workspace</Button>
    </ActionForm>
  </AuthFrame>;
}
