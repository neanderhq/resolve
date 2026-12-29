'use client';
import { useState } from 'react';
import { Notice } from '@/components/ui/display';
import { Field } from '@/components/ui/field';
import { SecretInput } from '@/components/house/secret-input';
import { Input } from '@/components/ui/input';
import { Select, type Option } from '@/components/ui/select';
import { ActionForm, SubmitButton } from './forms';
import { amount, roleLabel } from './status';

const abilities: Record<string, string> = {
  customer: 'Sends requests and sees the answers.', agent: 'Answers the tickets of their groups.',
  manager: 'Like an agent, and publishes help articles and merges tickets.', admin: 'Sees every ticket and changes everything in Settings.',
};
/** Everybody gets in one of three ways. The email is the usual one, when this app can send any. */
export function PersonForm({ organizations, byEmail }: { organizations: Option[]; byEmail: boolean }) {
  const [role, setRole] = useState('customer'), [way, setWay] = useState(byEmail ? 'email' : 'link');
  return <ActionForm operation="contact" stay layout="window" done={way === 'email' ? 'Added. The invitation is on its way' : 'Person added'} actions={<SubmitButton pending="Adding…">{way === 'email' ? 'Add and invite' : 'Add person'}</SubmitButton>}>
    <Field label="Full name"><Input name="name" maxLength={200} required /></Field><Field label="Email"><Input name="email" type="email" maxLength={254} required /></Field>
    <Field label="Role" hint={abilities[role]}><Select name="role" value={role} onValueChange={setRole} options={Object.keys(abilities).map(value => ({ value, label: roleLabel(value) }))} /></Field>
    {role === 'customer' && <Field label="Customer organization"><Select name="organization_id" options={[{ value: '', label: 'None' }, ...organizations]} /></Field>}
    <Field label="How they get in" hint={way === 'email' ? 'They choose their own password. The link works once, within 7 days.' : way === 'link' ? 'Create a private link on their record afterwards, and send it yourself.' : 'Tell them the password yourself. They can change it later.'}>
      <Select value={way} onValueChange={setWay} options={[...(byEmail ? [{ value: 'email', label: 'Email an invitation' }] : []), { value: 'link', label: 'Send a link yourself' }, { value: 'password', label: 'Set a first password' }]} /></Field>
    {way === 'email' && <input type="hidden" name="invite" value="yes" />}
    {way === 'password' && <Field label="Initial password" htmlFor="initial-password" hint="At least 12 characters."><SecretInput id="initial-password" name="password" autoComplete="new-password" minLength={12} maxLength={128} required /></Field>}
  </ActionForm>;
}

/** Says what the new role means before it is saved. */
export function RoleForm({ id, name, role, self, loose }: { id: string; name: string; role: string; self: boolean; /** Tickets of theirs that have no group. */ loose: number }) {
  const [next, setNext] = useState(role), down = role === 'admin' && next !== 'admin';
  return <ActionForm operation="change-role" stay layout="window" done="Role changed" actions={<SubmitButton disabled={next === role}>Change role</SubmitButton>}>
    <input type="hidden" name="id" value={id} /><input type="hidden" name="from" value={role} />
    <Field label="Role" hint={abilities[next]}><Select name="role" value={next} onValueChange={setNext} options={['agent', 'manager', 'admin'].map(value => ({ value, label: roleLabel(value) }))} /></Field>
    {next !== role && <Notice tone={down ? 'warning' : 'neutral'} role="status">{next === 'admin' ? `${name} will see every ticket and can change people, groups and settings.`
      : down ? `${self ? 'You' : name} will only see tickets of ${self ? 'your' : 'their'} groups and can no longer change settings.${self ? ' Only another administrator can turn this back.' : ''}${loose ? ` ${amount(loose, 'ticket')} without a group ${loose === 1 ? 'becomes' : 'become'} unassigned.` : ''}`
        : 'It counts at once. Groups and tickets stay the same.'}</Notice>}
  </ActionForm>;
}
