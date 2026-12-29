import Link from 'next/link';
import { PageHeading } from '@/components/house/app-shell';
import { Button } from '@/components/ui/button';
import { Field, FieldRow } from '@/components/ui/field';
import { Input, Select, Textarea } from '@/components/ui/input';
import { workspaceData, directory } from '../../../lib/resolve.ts';
import { ActionForm, SubmitButton } from '../../forms';
import { TicketClassification } from '../../ticket-classification';
import { handlePageError, sessionToken } from '../../ui';

export default async function NewTicket() {
  const session = await sessionToken();
  const { user, groups } = await workspaceData(session).catch(handlePageError);
  const staff = user.role !== 'customer';
  const people = staff ? (await directory(session)).contacts.filter(person => person.role === 'customer' && person.active) : [];
  return <div className="mx-auto w-full max-w-3xl">
    <PageHeading title="New ticket" description={staff ? 'Record a request for a customer.' : 'Tell us what happened. We answer in the same conversation.'} />
    <section data-panel="" className="p-6 max-sm:p-4"><ActionForm operation="create-ticket" className="gap-5" actions={<><SubmitButton pending="Creating…">Create ticket</SubmitButton><Button variant="secondary" asChild><Link href="/">Cancel</Link></Button></>}>
      {staff && <><Field label="Customer"><Select name="requester_id" required><option value="">Choose a customer</option>{people.map(person => <option key={person.id} value={person.id}>{person.name} — {person.email}</option>)}</Select></Field>
        <FieldRow>
          <Field label="Group"><Select name="group_id" required={user.role !== 'admin'}>{user.role === 'admin' && <option value="">Ungrouped triage</option>}{groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</Select></Field>
          <Field label="Intake channel"><Select name="channel" defaultValue="portal"><option value="portal">Portal / staff entry</option><option value="phone">Phone</option><option value="walk_up">Walk-up</option></Select></Field>
        </FieldRow></>}
      <Field label="Subject"><Input name="subject" placeholder="What can we help with?" maxLength={200} required /></Field>
      <Field label="Tell us more" hint="Files can be added to the message after the ticket is created."><Textarea name="body" rows={7} maxLength={20000} placeholder="Share what happened and what you need. Please don’t include passwords or other secrets." required /></Field>
      <FieldRow>
        <Field label="Priority"><Select name="priority" defaultValue="normal"><option value="low">Low — no rush</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></Select></Field>
        {staff && <TicketClassification />}
      </FieldRow>
      <p className="text-xs text-muted-foreground">Only the requester, permitted staff and people given access can see it.{!staff && ' New tickets go to an administrator first.'}</p>
    </ActionForm></section>
  </div>;
}
