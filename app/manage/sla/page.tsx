import Link from 'next/link';
import { slaPolicyData } from '../../../lib/resolve.ts';
import { Shell, handlePageError, sessionToken } from '../../ui';
import { ActionForm } from '../../forms';
import { PolicyForm } from './policy-form';

export default async function SlaPolicies() {
  const { user, policies, groups } = await slaPolicyData(await sessionToken()).catch(handlePageError);
  return <Shell user={user} active="manage">
    <Link href="/manage">← People &amp; teams</Link>
    <h1>SLA policies</h1>
    <p>Track the first human staff public reply and total active time to resolution. Waiting for the customer pauses both clocks. Resolving stops them; reopening resumes elapsed time without erasing breaches or the first response.</p>
    <p className="muted">A group-specific policy wins, then a matching tier, then priority. Equal matches use policy ID order. Changes apply from now, never rewriting earlier time. If no new policy matches, an already tracked ticket keeps its last policy. No clock runs before its first matching policy. Existing conversations start tracking when a policy first applies; historical pauses are not guessed.</p>
    <section className="panel"><h2>Scheduled checks</h2><p>Run SLA routing, escalation and reminder checks every five minutes through Neander.</p>
      <ActionForm operation="enable-schedule"><button className="secondary">Enable scheduled checks</button></ActionForm>
    </section>
    <section className="panel"><h2>New policy</h2><PolicyForm groups={groups} /></section>
    {policies.map(policy => <details className="panel" key={policy.id}><summary>{policy.name} · {policy.enabled ? 'enabled' : 'disabled'}</summary><PolicyForm policy={policy} groups={groups} /></details>)}
  </Shell>;
}
