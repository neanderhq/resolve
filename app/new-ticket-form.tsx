import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Field, FieldRow } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { directory, type Named } from '../lib/resolve.ts';
import { ActionForm, SubmitButton } from './forms';
import { LeaveGuard } from './leave-guard';
import { TicketClassification } from './ticket-classification';
import { FormFiles } from './message-files';

/** In the drawer over the ticket list, or on its own page for a direct link. */
export async function NewTicketForm({ session, role, groups, page = false }: { session: string | undefined; role: string; groups: Named[]; page?: boolean }) {
  const staff = role !== 'customer';
  const people = staff ? (await directory(session)).contacts.filter(person => person.role === 'customer' && person.active) : [];
  return <ActionForm operation="create-ticket" layout={page ? 'page' : 'window'} done="Ticket created" className={page ? 'gap-5' : undefined} actions={<><SubmitButton pending="Creating…">Create ticket</SubmitButton>{page && <Button variant="secondary" asChild><Link href="/">Cancel</Link></Button>}</>}>
      {page && <LeaveGuard />}
      {staff && <><Field label="Customer"><Select name="requester_id" required options={[{ value: '', label: 'Choose a customer' }, ...people.map(person => ({ value: person.id, label: `${person.name} — ${person.email}` }))]} /></Field>
        <FieldRow>
          <Field label="Group"><Select name="group_id" required={role !== 'admin'} options={[...(role === 'admin' ? [{ value: '', label: 'No group yet' }] : []), ...groups.map(group => ({ value: group.id, label: group.name }))]} /></Field>
          <Field label="Channel"><Select name="channel" defaultValue="portal" options={[{ value: 'portal', label: 'Portal' }, { value: 'phone', label: 'Phone' }, { value: 'walk_up', label: 'Walk-up' }]} /></Field>
        </FieldRow></>}
      <Field label="Subject"><Input name="subject" placeholder="What can we help with?" maxLength={200} required /></Field>
      <Field label="Tell us more"><Textarea name="body" rows={7} maxLength={20000} placeholder="Share what happened and what you need. Please don’t include passwords or other secrets." required /></Field>
      <FormFiles />
      <FieldRow>
        <Field label="Priority"><Select name="priority" defaultValue="normal" options={[{ value: 'low', label: 'Low — no rush' }, { value: 'normal', label: 'Normal' }, { value: 'high', label: 'High' }, { value: 'urgent', label: 'Urgent' }]} /></Field>
        {staff && <TicketClassification />}
      </FieldRow>
      <p className="text-xs text-muted-foreground">Only the requester, permitted staff and people given access can see it.{!staff && ' New tickets go to an administrator first.'}</p>
    </ActionForm>;
}
