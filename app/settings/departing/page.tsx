import Link from 'next/link';
import { Fold } from '@/components/ui/display';
import { SettingsSection } from '@/components/ui/settings';
import { operationsData } from '../../../lib/operations.ts';
import { handlePageError, sessionToken } from '../../ui';
import { HandOver } from './hand-over';
import { titled } from '../../../lib/page-title.ts';

export const metadata = titled('Departing staff');
export default async function DepartingPage({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const { from } = await searchParams, { user, people, work } = await operationsData(await sessionToken()).catch(handlePageError);
  return <SettingsSection title="Departing staff" description="Hands every ticket and article to somebody else, then turns the account off and signs it out. History stays.">
    <div data-panel="" className="divide-y divide-edge">
      <HandOver key={from} actorId={user.id} from={from ?? ''} people={people} work={work} />
      <Fold title="If an administrator cannot sign in"><p className="text-muted-foreground">Use <Link data-text-link="" href="/recover">password recovery</Link>. It needs working email, the link lasts 30 minutes, and older sessions end. There is no default password and no way around it. Without email or an active administrator, follow the recovery steps in the handover guide. Never run the first setup again.</p></Fold>
    </div>
  </SettingsSection>;
}
