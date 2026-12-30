import type { ReactNode } from 'react';
import { transaction } from '../../lib/db.ts';
import { authorized } from '../../lib/resolve.ts';
import { SettingsFrame } from '../settings-frame';
import { handlePageError, sessionToken } from '../ui';

export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const session = await sessionToken();
  const user = await transaction(client => authorized(client, session)).catch(handlePageError);
  return <SettingsFrame role={user.role}>{children}</SettingsFrame>;
}
