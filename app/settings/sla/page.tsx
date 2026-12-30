import { ChevronRight, Plus, Timer } from 'lucide-react';
import { Modal } from '@/components/ui/dialog';
import { Badge, Empty, Fold, type Tone } from '@/components/ui/display';
import { SettingRow } from '@/components/house/setting-row';
import { SettingsSection } from '@/components/ui/settings';
import { slaPolicyData } from '../../../lib/resolve.ts';
import { FilterTable } from '../../filter-table';
import { ActionForm, SubmitButton } from '../../forms';
import { duration, words } from '../../status';
import { DateLabel, handlePageError, sessionToken } from '../../ui';
import { PolicyForm } from './policy-form';
import { titled } from '../../../lib/page-title.ts';

const checks: Record<string, [label: string, tone: Tone]> = { on: ['On', 'success'], waiting: ['Starting', 'info'], failing: ['Problem', 'critical'], stopped: ['Stopped', 'critical'], off: ['Off', 'neutral'] };
const checksHelp: Record<string, string> = {
  waiting: 'The first check starts within five minutes.', failing: 'The last check did not finish. Email and routing may be late. It is tried again every five minutes.',
  stopped: 'No check has run for a while, so no email comes in or goes out. Turn them on again.', off: 'No email comes in or goes out until you turn them on.',
};

export const metadata = titled('SLA policies');
export default async function SlaPolicies() {
  const { policies, groups, schedule } = await slaPolicyData(await sessionToken()).catch(handlePageError);
  const scope = (policy: (typeof policies)[number]) => [policy.priority === '*' ? 'Any priority' : words(policy.priority), policy.tier || 'any tier', groups.find(group => group.id === policy.group_id)?.name ?? 'any group'].join(' · ');
  return <SettingsSection title="SLA policies" description="How soon a person answers, and how soon a ticket is resolved, in business hours."
    action={<Modal drawer at="policy" look="default" label="New policy" icon={<Plus aria-hidden="true" />} title="New policy" description="It applies from now on and never changes earlier time."><PolicyForm groups={groups} /></Modal>}>
    <FilterTable label="SLA policies" search="Search policies" noun={['policy', 'policies']} empty={<Empty icon={Timer} title="No policies yet">Create the first one to start measuring response and resolution time.</Empty>}
      filters={[{ key: 'status', label: 'Status', any: 'All statuses', options: [{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }] }]}
      head={<tr><th>Policy</th><th className="max-sm:hidden">First response</th><th className="max-sm:hidden">Resolution</th><th className="max-lg:hidden">Time zone</th><th>Status</th><th className="w-12"><span className="sr-only">Open</span></th></tr>}
      rows={policies.map(policy => ({ id: policy.id, text: `${policy.name} ${scope(policy)}`, facets: { status: policy.enabled ? 'on' : 'off' }, row: <tr key={policy.id} data-row=""><td><Modal drawer at={policy.id} look="row" label={policy.name} title={policy.name} description="Changes apply from now on."><PolicyForm policy={policy} groups={groups} /></Modal><p className="text-xs text-muted-foreground">{scope(policy)}</p></td>
        <td className="whitespace-nowrap max-sm:hidden">{duration(policy.response_minutes, true)}</td><td className="whitespace-nowrap max-sm:hidden">{duration(policy.resolution_minutes, true)}</td><td className="max-lg:hidden">{policy.timezone.replaceAll('_', ' ')}</td><td><Badge tone={policy.enabled ? 'success' : 'neutral'}>{policy.enabled ? 'On' : 'Off'}</Badge></td><td><ChevronRight aria-hidden="true" className="ms-auto size-4 text-muted-foreground" /></td></tr> }))} />
    <div data-panel="" className="mt-6 divide-y divide-edge">
      <SettingRow id="checks" label="Scheduled checks" help={<>Email, routing, raised priorities and reminders run every five minutes. {checksHelp[schedule.state]}</>}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 sm:justify-end">
          <span className="flex flex-wrap items-center gap-2"><Badge tone={checks[schedule.state][1]}>{checks[schedule.state][0]}</Badge>{schedule.last && <span className="text-sm text-muted-foreground">Last check <DateLabel date={schedule.last} time /></span>}</span>
          {['off', 'stopped'].includes(schedule.state) && <ActionForm operation="enable-schedule" stay done="Scheduled checks are on" actions={<SubmitButton variant="secondary" pending="Turning on…">{schedule.state === 'off' ? 'Turn on' : 'Turn on again'}</SubmitButton>} />}
        </div></SettingRow>
      <Fold title="How a policy is chosen"><ul className="grid list-disc gap-1.5 ps-5 text-muted-foreground">
        <li>A policy for the ticket’s group wins, then one for its tier, then one for its priority.</li>
        <li>Waiting for the customer pauses both clocks. Resolving stops them, and reopening continues where they stopped.</li>
        <li>Missed targets and the first response are never erased.</li>
        <li>No clock runs before a first policy matches. If none matches later, the ticket keeps its last policy.</li>
      </ul></Fold>
    </div></SettingsSection>;
}
