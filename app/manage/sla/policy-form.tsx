'use client';
import { useState } from 'react';
import { ActionForm } from '../../forms';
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
  return <ActionForm operation="sla-policy">
    {policy && <><input type="hidden" name="id" value={policy.id} /><input type="hidden" name="version" value={policy.version} /></>}
    <label>Policy name<input name="name" defaultValue={policy?.name} maxLength={100} required /></label>
    <label>Priority<select name="priority" defaultValue={policy?.priority ?? '*'}>{['*', 'low', 'normal', 'high', 'urgent'].map(priority => <option key={priority} value={priority}>{priority === '*' ? 'Any priority' : priority}</option>)}</select></label>
    <label>Support tier<input name="tier" defaultValue={policy?.tier} maxLength={80} placeholder="Blank matches any tier" /></label>
    <label>Group<select name="group_id" defaultValue={policy?.group_id ?? ''}><option value="">Any group</option>{groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>
    <label>First human response (business minutes)<input name="response_minutes" type="number" min={1} max={525600} defaultValue={policy?.response_minutes} required /></label>
    <label>Resolution (business minutes)<input name="resolution_minutes" type="number" min={1} max={525600} defaultValue={policy?.resolution_minutes} required /></label>
    <label>IANA time zone<input name="timezone" defaultValue={policy?.timezone ?? 'UTC'} placeholder="e.g. Asia/Dubai" maxLength={100} required /></label>
    <p className="muted">Local 24-hour hours, for example 09:00-12:00, 13:00-17:00. Leave closed days blank. Split overnight hours at midnight. Daylight-saving changes follow the chosen time zone.</p>
    {days.map((day, index) => <label key={day}>{day} hours<input value={hours[index]} onChange={event => setHours(hours.map((value, position) => position === index ? event.target.value : value))} maxLength={200} /></label>)}
    <input type="hidden" name="weekly" value={JSON.stringify(hours.map(parseHours))} />
    <label>Holidays (one local YYYY-MM-DD date per line)<textarea value={holidays} onChange={event => setHolidays(event.target.value)} maxLength={5000} /></label>
    <input type="hidden" name="holidays" value={JSON.stringify(holidays.split('\n').map(day => day.trim()).filter(Boolean))} />
    <label>Policy status<select name="enabled" defaultValue={policy?.enabled === false ? 'no' : 'yes'}><option value="yes">Enabled</option><option value="no">Disabled for new matches</option></select></label>
    <h3>Optional local automation</h3>
    <p className="muted">Off unless configured. Run the local worker explicitly; no live scheduler is connected. Active means an enabled agent account in the destination group, not online presence. Follow-ups and closure reminders are staff-only notices, not customer email. Reminder delays are wall-clock minutes.</p>
    <label>Route unassigned tickets to group (round robin)<select name="route_group_id" defaultValue={policy?.route_group_id ?? ''}><option value="">No automatic routing</option>{groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>
    <label>Escalation priority after breach<select name="escalation_priority" defaultValue={policy?.escalation_priority ?? ''}><option value="">No automatic escalation</option>{['low', 'normal', 'high', 'urgent'].map(priority => <option key={priority}>{priority}</option>)}</select></label>
    <label>Pending-customer follow-up delay (wall minutes)<input name="followup_minutes" type="number" min={1} max={525600} defaultValue={policy?.followup_minutes ?? ''} /></label>
    <label>Resolved closure-review delay (wall minutes)<input name="closure_reminder_minutes" type="number" min={1} max={525600} defaultValue={policy?.closure_reminder_minutes ?? ''} /></label>
    <button className="primary">{policy ? 'Save SLA policy' : 'Create SLA policy'}</button>
  </ActionForm>;
}
