'use client';
import { useState } from 'react';
import { Field, FieldRow } from '@/components/ui/field';
import { Input, Select, Textarea } from '@/components/ui/input';
import { ActionForm, SubmitButton } from '../../forms';
import { words } from '../../status';
import type { PolicyRecord } from '../../../lib/sla.ts';

const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
function parseHours(value: string) {
  if (!value.trim()) return [];
  return value.split(',').map(range => range.trim().split('-').map(time => {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time) && time !== '24:00') return -1;
    const [hours, minutes] = time.split(':').map(Number);
    return hours * 60 + minutes;
  }));
}

export function PolicyForm({ policy, groups }: { policy?: PolicyRecord; groups: { id: string; name: string }[] }) {
  const [hours, setHours] = useState(days.map((day, index) => policy ? policy.weekly[index].map(([start, end]) => `${clock(start)}-${clock(end)}`).join(', ') : index > 0 && index < 6 ? '09:00-17:00' : ''));
  const [holidays, setHolidays] = useState(policy?.holidays.join('\n') ?? '');
  const heading = 'border-t border-edge pt-4 text-base leading-6 font-semibold';
  return <ActionForm operation="sla-policy" layout="window" actions={<SubmitButton>{policy ? 'Save SLA policy' : 'Create SLA policy'}</SubmitButton>}>
    {policy && <><input type="hidden" name="id" value={policy.id} /><input type="hidden" name="version" value={policy.version} /></>}
    <Field label="Policy name"><Input name="name" defaultValue={policy?.name} maxLength={100} required /></Field>
    <FieldRow>
      <Field label="Policy status"><Select name="enabled" defaultValue={policy?.enabled === false ? 'no' : 'yes'}><option value="yes">Enabled</option><option value="no">Disabled for new matches</option></Select></Field>
      <Field label="Priority"><Select name="priority" defaultValue={policy?.priority ?? '*'}>{['*', 'low', 'normal', 'high', 'urgent'].map(priority => <option key={priority} value={priority}>{priority === '*' ? 'Any priority' : words(priority)}</option>)}</Select></Field>
      <Field label="Support tier"><Input name="tier" defaultValue={policy?.tier} maxLength={80} placeholder="Blank matches any tier" /></Field>
      <Field label="Group"><Select name="group_id" defaultValue={policy?.group_id ?? ''}><option value="">Any group</option>{groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</Select></Field>
    </FieldRow>
    <FieldRow long>
      <Field label="First human response (business minutes)"><Input name="response_minutes" type="number" min={1} max={525600} defaultValue={policy?.response_minutes} required /></Field>
      <Field label="Resolution (business minutes)"><Input name="resolution_minutes" type="number" min={1} max={525600} defaultValue={policy?.resolution_minutes} required /></Field>
    </FieldRow>
    <h3 className={heading}>Business hours</h3>
    <Field label="IANA time zone"><Input name="timezone" defaultValue={policy?.timezone ?? 'UTC'} placeholder="e.g. Asia/Dubai" maxLength={100} required /></Field>
    <p className="text-xs text-muted-foreground">Use 24-hour times, such as 09:00-12:00, 13:00-17:00. Leave closed days blank. Split overnight hours at midnight.</p>
    <FieldRow>{days.map((day, index) => <Field key={day} label={`${day} hours`}><Input value={hours[index]} onChange={event => setHours(hours.map((value, position) => position === index ? event.target.value : value))} maxLength={200} placeholder="Closed" /></Field>)}</FieldRow>
    <input type="hidden" name="weekly" value={JSON.stringify(hours.map(parseHours))} />
    <Field label="Holidays (one local YYYY-MM-DD date per line)"><Textarea value={holidays} onChange={event => setHolidays(event.target.value)} maxLength={5000} /></Field>
    <input type="hidden" name="holidays" value={JSON.stringify(holidays.split('\n').map(day => day.trim()).filter(Boolean))} />
    <h3 className={heading}>Automation</h3>
    <p className="text-xs text-muted-foreground">Off until you choose something, and it needs scheduled checks. Follow-ups and closure reminders go to staff only, never to customers.</p>
    <FieldRow long>
      <Field label="Route unassigned tickets to group (round robin)"><Select name="route_group_id" defaultValue={policy?.route_group_id ?? ''}><option value="">No automatic routing</option>{groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</Select></Field>
      <Field label="Escalation priority after breach"><Select name="escalation_priority" defaultValue={policy?.escalation_priority ?? ''}><option value="">No automatic escalation</option>{['low', 'normal', 'high', 'urgent'].map(priority => <option key={priority} value={priority}>{words(priority)}</option>)}</Select></Field>
      <Field label="Pending-customer follow-up delay (wall minutes)"><Input name="followup_minutes" type="number" min={1} max={525600} defaultValue={policy?.followup_minutes ?? ''} /></Field>
      <Field label="Resolved closure-review delay (wall minutes)"><Input name="closure_reminder_minutes" type="number" min={1} max={525600} defaultValue={policy?.closure_reminder_minutes ?? ''} /></Field>
    </FieldRow>
  </ActionForm>;
}
