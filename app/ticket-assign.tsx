'use client';
import { useState, type ReactNode } from 'react';
import { Notice } from '@/components/ui/display';
import { Field } from '@/components/ui/field';
import { Select } from '@/components/ui/select';
import type { Named } from '../lib/resolve.ts';
import { priorities } from '../lib/ticket-options.ts';
import { ActionForm, SubmitButton } from './forms';
import { words } from './status';

/** Group, person and priority. The people follow the chosen group. Passing a ticket to a group somebody is not in says first what that means. */
export function TicketAssign({ children, admin, group, assignee, priority, groups, own, teams, keepsAccess }: { children: ReactNode; admin: boolean; group: string; assignee: string; priority: string; groups: Named[]; /** The groups this person works in. */ own: string[]; teams: (Named & { group_id: string | null })[]; keepsAccess: boolean }) {
  const [chosen, setChosen] = useState(group), [person, setPerson] = useState(assignee);
  const away = !admin && chosen !== group && !own.includes(chosen), leaving = away && !keepsAccess, name = groups.find(item => item.id === chosen)?.name ?? '';
  const people = teams.filter(item => (item.group_id ?? '') === chosen);
  return <ActionForm operation="assign" layout="window" chooses done={away ? `Ticket passed to ${name}` : undefined} actions={<SubmitButton>{away ? `Pass to ${name}` : 'Save details'}</SubmitButton>}>{children}
    <Field label="Group"><Select name="group_id" value={chosen} onValueChange={next => { setChosen(next); setPerson(current => teams.some(item => item.id === current && (item.group_id ?? '') === next) ? current : ''); }} options={[...(admin || !group ? [{ value: '', label: 'No group' }] : []), ...groups.map(item => ({ value: item.id, label: item.name }))]} /></Field>
    {away ? <><input type="hidden" name="assignee_id" value="" />{leaving && <input type="hidden" name="leaving" value="yes" />}
      <Notice tone="warning" role="status">{leaving ? `You are not in ${name}. After this you can no longer open this ticket or its messages, and only ${name} or an administrator can give it back.` : `You are not in ${name}. You keep access, because this ticket was shared with you.`} {name} decides who takes it.</Notice></>
      : <Field label="Assigned to" hint={people.length ? undefined : 'Nobody works in this group yet.'}><Select name="assignee_id" value={person} onValueChange={setPerson} options={[{ value: '', label: 'Unassigned' }, ...people.map(item => ({ value: item.id, label: item.name }))]} /></Field>}
    <Field label="Priority"><Select name="priority" defaultValue={priority} options={priorities.map(value => ({ value, label: words(value) }))} /></Field>
  </ActionForm>;
}
