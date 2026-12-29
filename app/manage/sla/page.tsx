import { Plus, Timer } from 'lucide-react';
import { PageHeading, PanelHeading } from '@/components/house/app-shell';
import { Modal } from '@/components/ui/dialog';
import { Badge, Empty, Fold, TableFrame } from '@/components/ui/display';
import { slaPolicyData } from '../../../lib/resolve.ts';
import { ActionForm, SubmitButton } from '../../forms';
import { words } from '../../status';
import { handlePageError, sessionToken } from '../../ui';
import { PolicyForm } from './policy-form';

export default async function SlaPolicies() {
  const { policies, groups } = await slaPolicyData(await sessionToken()).catch(handlePageError);
  const scope = (policy: (typeof policies)[number]) => [policy.priority === '*' ? 'Any priority' : words(policy.priority), policy.tier || 'any tier', groups.find(group => group.id === policy.group_id)?.name ?? 'any group'].join(' · ');
  return <><PageHeading title="SLA policies" description="How soon a person answers, and how soon a ticket is resolved.">
    <Modal drawer at="policy" look="default" label="New policy" icon={<Plus aria-hidden="true" />} title="New policy" description="It applies from now on and never changes earlier time."><PolicyForm groups={groups} /></Modal></PageHeading>
    <TableFrame label="SLA policies" after={!policies.length && <Empty icon={Timer} title="No policies yet">Create the first one to start measuring response and resolution time.</Empty>}>
      <thead><tr><th>Policy</th><th className="text-end max-sm:hidden">First response</th><th className="text-end max-sm:hidden">Resolution</th><th className="max-md:hidden">Time zone</th><th>Status</th></tr></thead>
      <tbody>{policies.map(policy => <tr key={policy.id} data-row=""><td><Modal drawer at={policy.id} look="row" label={policy.name} title={policy.name} description="Changes apply from now on."><PolicyForm policy={policy} groups={groups} /></Modal><p className="text-xs text-muted-foreground">{scope(policy)}</p></td>
        <td className="text-end whitespace-nowrap tabular-nums max-sm:hidden">{policy.response_minutes} min</td><td className="text-end whitespace-nowrap tabular-nums max-sm:hidden">{policy.resolution_minutes} min</td><td className="max-md:hidden">{policy.timezone}</td><td><Badge tone={policy.enabled ? 'success' : 'neutral'}>{policy.enabled ? 'Enabled' : 'Disabled'}</Badge></td></tr>)}</tbody>
    </TableFrame>
    <section data-panel="" className="mt-4 divide-y divide-edge">
      <PanelHeading title="Scheduled checks" description="Routing, escalation and reminders run every five minutes through Neander."><ActionForm operation="enable-schedule" className="justify-items-end" actions={<SubmitButton variant="secondary" pending="Enabling…">Enable scheduled checks</SubmitButton>} /></PanelHeading>
      <Fold title="How a policy is chosen"><ul className="grid list-disc gap-1.5 ps-5 text-muted-foreground">
        <li>A policy for the ticket’s group wins, then one for its tier, then one for its priority.</li>
        <li>Waiting for the customer pauses both clocks. Resolving stops them, and reopening continues where they stopped.</li>
        <li>Breaches and the first response are never erased.</li>
        <li>No clock runs before a first policy matches. If none matches later, the ticket keeps its last policy.</li>
      </ul></Fold>
    </section></>;
}
