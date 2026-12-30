import Link from 'next/link';
import { ChevronRight, MailCheck, ShieldCheck } from 'lucide-react';
import { PageHeading } from '@/components/house/app-shell';
import { InitialsAvatar } from '@/components/house/initials-avatar';
import { Modal } from '@/components/ui/dialog';
import { Badge, Empty, Notice, Properties, SectionHeading, type Tone } from '@/components/ui/display';
import { Field } from '@/components/ui/field';
import { PageTabs } from '@/components/ui/page-tabs';
import { Select } from '@/components/ui/select';
import { transaction } from '../../lib/db.ts';
import { mailReviewData, type Waiting } from '../../lib/mail-review.ts';
import { managedMailAvailable } from '../../lib/managed-email-api.ts';
import { authorized } from '../../lib/resolve.ts';
import { scheduleStatus } from '../../lib/schedule-status.ts';
import { FilterTable } from '../filter-table';
import { ActionForm, SubmitButton } from '../forms';
import { MailNotes } from '../mail-notes';
import { DateLabel, handlePageError, sessionToken } from '../ui';
import { titled } from '../../lib/page-title.ts';

const states: Record<string, [label: string, tone: Tone]> = { pending: ['To check', 'warning'], ticket: ['Ticket created', 'success'], reviewed: ['Reviewed', 'success'], dismissed: ['Dismissed', 'neutral'], spam: ['Spam', 'neutral'] };
const State = ({ state }: { state: string }) => <Badge tone={states[state][1]}>{states[state][0]}</Badge>;
const part = 'grid gap-3 px-6 py-5';
const Row = ({ id, subject, sender, state, date, children }: { id: string; subject: string; sender: string; state: string; date: Date; children: React.ReactNode }) => <tr data-row="">
  <td className="w-full"><div className="flex min-w-0 items-center gap-3"><InitialsAvatar name={sender} size="small" /><div className="min-w-0"><Modal drawer at={id} look="row" label={subject || 'No subject'} title={subject || 'No subject'} description={sender}>
    <div className="min-h-0 divide-y divide-edge overflow-y-auto">{children}</div></Modal><p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{sender}</p><div className="mt-2 sm:hidden"><State state={state} /></div></div></div></td>
  <td className="max-sm:hidden"><State state={state} /></td><td className="text-muted-foreground max-md:hidden"><DateLabel date={date} /></td><td><ChevronRight aria-hidden="true" className="ms-auto size-4 text-muted-foreground" /></td>
</tr>;
const head = <tr><th>Email</th><th className="max-sm:hidden">Status</th><th className="max-md:hidden">Date</th><th className="w-12"><span className="sr-only">Open</span></th></tr>;
const Text = ({ children }: { children: string }) => <section className={part}><SectionHeading title="Message" /><p className="article-text">{children || 'This email had no text.'}</p></section>;
const Back = ({ kind, id, sender }: { kind: string; id: string; sender: string }) => <section className={part}><SectionHeading title="Not spam?" /><p className="text-muted-foreground">{kind === 'ticket' ? 'The ticket goes back to the lists' : 'The email goes back to “To check”'}. New email from {sender} becomes a ticket again.</p>
  <ActionForm operation="not-spam" stay done="Not spam any more" actions={<SubmitButton variant="secondary">Not spam</SubmitButton>}><input type="hidden" name="kind" value={kind} /><input type="hidden" name="id" value={id} /></ActionForm></section>;

export const metadata = titled('Email triage');
export default async function IntakePage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const session = await sessionToken(), { tab } = await searchParams;
  const { items, spam, customers, schedule } = await transaction(async client => {
    const user = await authorized(client, session);
    return { ...await mailReviewData(client, user), schedule: await scheduleStatus(client, user.tenant_id) };
  }).catch(handlePageError);
  const people = customers.map(person => ({ value: person.id, label: `${person.name} — ${person.email}` }));
  const known = (item: Waiting) => item.contact_role === 'customer' && item.contact_active ? item.contact_id! : '';
  const staffSender = (item: Waiting) => Boolean(item.contact_role && item.contact_role !== 'customer');
  const waiting = items.filter(item => item.state !== 'spam'), junk = items.filter(item => item.state === 'spam');
  const open = waiting.filter(item => item.state === 'pending').length;
  const details = (item: Waiting) => <section aria-label="Details" className={part}><Properties items={[['Received', <DateLabel key="date" date={item.created_at} time />], ['Status', <State key="state" state={item.state} />], ['Why it is here', item.reason]]} />
    <MailNotes notes={{ ...item, verified: item.verified || item.state === 'ticket' }} /></section>;
  const spamRows = [
    ...spam.map(ticket => ({ id: ticket.id, text: `${ticket.subject} ${ticket.sender}`, date: ticket.spam_at, row: <Row key={ticket.id} id={ticket.id} subject={ticket.subject} sender={ticket.sender} state="spam" date={ticket.spam_at}>
      <section aria-label="Details" className={part}><Properties items={[['Ticket', `#${ticket.number}`], ['Marked by', ticket.marked_by], ['Marked', <DateLabel key="date" date={ticket.spam_at} time />]]} /></section><Text>{ticket.body}</Text><Back kind="ticket" id={ticket.id} sender={ticket.sender} /></Row> })),
    ...junk.map(item => ({ id: item.id, text: `${item.subject} ${item.sender}`, date: item.created_at, row: <Row key={item.id} id={item.id} subject={item.subject} sender={item.sender} state="spam" date={item.created_at}>{details(item)}<Text>{item.body}</Text><Back kind="email" id={item.id} sender={item.sender} /></Row> })),
  ].sort((one, other) => other.date.getTime() - one.date.getTime());
  return <><PageHeading title="Email triage" description="New email becomes a ticket by itself. What needs a person first waits here, and spam is kept here." />
    {managedMailAvailable() && !['on', 'waiting'].includes(schedule.state) && <Notice tone="warning" className="mb-4">Email is not being collected right now. <Link data-text-link="" href="/settings/sla#checks-label">Check the scheduled checks</Link></Notice>}
    <PageTabs label="Email" initial={tab} tabs={[
      { value: 'check', label: 'To check', count: open, content: <FilterTable label="Email to check" search="Search email" noun={['email', 'emails']} head={head}
        empty={<Empty icon={MailCheck} title="Nothing to check">Email that cannot become a ticket by itself waits here, for example when a colleague sent it.</Empty>}
        filters={[{ key: 'status', label: 'Status', any: 'All statuses', options: [...new Set(waiting.map(item => item.state))].map(value => ({ value, label: states[value][0] })) }]}
        rows={waiting.map(item => ({ id: item.id, text: `${item.subject} ${item.sender}`, facets: { status: item.state }, row: <Row key={item.id} id={item.id} subject={item.subject} sender={item.sender} state={item.state} date={item.created_at}>
          {details(item)}<Text>{item.body}</Text>
          {item.ticket_id ? <section className={part}><SectionHeading title="Ticket" /><p><Link data-text-link="" href={`/tickets/${item.ticket_id}`}>Open the ticket</Link></p></section> : <>
            <section className={part}><SectionHeading title="Create a ticket" />
              <ActionForm operation="review-mail" follow done="Ticket created" actions={<SubmitButton pending="Creating…">Create ticket</SubmitButton>}><input type="hidden" name="id" value={item.id} /><input type="hidden" name="state" value="ticket" />
                <Field label="Customer" hint="Your answers go to this person. The sender gets no automatic email."><Select key={known(item)} name="requester_id" required={Boolean(item.contact_id)} defaultValue={known(item)} options={[{ value: '', label: item.contact_id ? 'Choose a customer' : `New customer — ${item.sender}` }, ...people]} /></Field></ActionForm></section>
            <section className={part}><SectionHeading title="No ticket needed" /><p className="text-muted-foreground">{staffSender(item) ? '' : 'Spam also stops later email from this address. '}Nobody writes to the sender.</p>
              <div className="flex flex-wrap gap-2">{([['reviewed', 'Mark as reviewed'], ['dismissed', 'Dismiss'], ['spam', 'Mark as spam']] as const).filter(([state]) => state !== item.state && !(state === 'spam' && staffSender(item))).map(([state, label]) => <ActionForm key={state} operation="review-mail" stay actions={<SubmitButton variant="secondary">{label}</SubmitButton>}><input type="hidden" name="id" value={item.id} /><input type="hidden" name="state" value={state} /></ActionForm>)}</div></section></>}
        </Row> }))} /> },
      { value: 'spam', label: 'Spam', count: spamRows.length, content: <FilterTable label="Spam" search="Search spam" noun={['email', 'emails']} head={head} rows={spamRows}
        empty={<Empty icon={ShieldCheck} title="No spam">Tickets marked as spam, and later email from the same address, are kept here.</Empty>} /> },
    ]} /></>;
}
