import { randomUUID } from 'node:crypto';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { COMPOSER_BROWSER_COOKIE, composerBrowserToken } from '../../../lib/composer-logout-server.ts';
import { notFound, redirect } from 'next/navigation';
import { notFoundTitle, titled } from '../../../lib/page-title.ts';
import { ticketData, ticketName } from '../../../lib/resolve.ts';
import { TicketGrants } from '../../ticket-grants';
import { TicketComposer } from '../../ticket-composer';
import { FileUpload } from '../../file-upload';
import { SentFiles } from '../../sent-files';
import { AppError } from '../../../lib/security.ts';
import { ActionForm, SubmitButton } from '../../forms';
import { PageInfo } from '../../app-frame';
import { TicketState } from '../../ticket-state';
import { EmailState } from '../../email-state';
import { TicketAssign } from '../../ticket-assign';
import { MailNotes } from '../../mail-notes';
import { SpamButton } from '../../spam-button';
import { channelLabel, words } from '../../status';
import { TicketClassification } from '../../ticket-classification';
import { CannedReplies, MergeTicket } from '../../ticket-collaboration';
import { SidePanel } from '../../side-panel';
import { TicketPresence } from '../../ticket-presence';
import { TicketSla } from '../../ticket-sla';
import { TicketSatisfaction } from '../../ticket-satisfaction';
import { DateLabel, Status, handlePageError, sessionToken } from '../../ui';
import { Lock } from 'lucide-react';
import { PageHeading, PanelHeading } from '@/components/house/app-shell';
import { InitialsAvatar } from '@/components/house/initials-avatar';
import { Modal } from '@/components/ui/dialog';
import { Chip, Fold, Notice, Person, Properties, SectionHeading } from '@/components/ui/display';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { Select } from '@/components/ui/select';

const managedReceiptLabel: Record<string, string> = {
  unconfirmed: 'Waiting for the email service',
  queued: 'Waiting to be sent',
  accepted: 'Sent. Whether it reached the inbox is not known',
  uncertain: 'It is not certain that this was sent',
  rejected: 'The email service refused it',
  expired: 'Not sent in time',
  conflict: 'Not sent: check this ticket and reply again',
};

type Props = { params: Promise<{ id: string }> };
// The tab names a ticket only to somebody who can open it.
export const generateMetadata = async ({ params }: Props) => ticketName(await sessionToken(), (await params).id).then(name => titled(name), () => titled(notFoundTitle));
export default async function TicketPage({ params }: Props) {
  const { id } = await params, session = await sessionToken();
  const browser = composerBrowserToken((await cookies()).get(COMPOSER_BROWSER_COOKIE)?.value);
  const data = await ticketData(session, id, browser ?? null).catch(error => { if (error instanceof AppError && error.status === 401) redirect(`/login?session=ended&return_to=${encodeURIComponent(`/tickets/${id}`)}`); if (error instanceof AppError && [400, 404].includes(error.status)) notFound(); return handlePageError(error); });
  const { user, ticket, composerBrowser, composerGeneration, composerOpenedAt, messages, groups, allGroups, teams, keepsAccess, canAssign, grants, drafts, recipients, deliveries, ccChoices, files, filesReach, events, canned, shared, mentionChoices, mergeChoices } = data;
  const writable = !ticket.merged_into, mailNotes = new Map(data.mailNotes.map(notes => [notes.message_id, notes]));
  const staff = user.role !== 'customer', people = canAssign;
  const fields = <><input type="hidden" name="ticket_id" value={ticket.id} /><input type="hidden" name="actor_id" value={user.id} /><input type="hidden" name="version" value={ticket.version} /></>;
  const completed = ['resolved', 'closed'].includes(ticket.status);
  const composer = { ticketId: ticket.id, actorId: user.id, browser: composerBrowser, logoutGeneration: composerGeneration, openedAt: composerOpenedAt, version: ticket.version };
  const section = 'grid gap-3 px-6 py-5';
  return <>
    <PageInfo label={`#${ticket.number}`} composerBrowser={composerBrowser} />
    <PageHeading title={ticket.subject} status={<Status status={ticket.status} />} description={<>#{ticket.number} · {ticket.requester} · {ticket.organization || 'Individual contact'} · Created <DateLabel date={ticket.created_at} /></>}>
      {people && writable && ticket.channel === 'email' && <SpamButton ticketId={ticket.id} version={ticket.version} sender={recipients.find(person => person.kind === 'To')?.email ?? ticket.requester} />}
      {writable && (completed
        ? <ActionForm operation="status" actions={<SubmitButton variant="secondary" pending="Reopening…">Reopen ticket</SubmitButton>}>{fields}<input type="hidden" name="status" value="open" /></ActionForm>
        : <Modal at="resolve" look="strong" label="Resolve ticket" title="Resolve this ticket?" description="The requester sees the resolution details.">
          <ActionForm operation="status" layout="window" actions={<SubmitButton pending="Resolving…">Resolve ticket</SubmitButton>}>{fields}<input type="hidden" name="status" value="resolved" /><Field label="Resolution details"><Textarea name="resolution_details" rows={4} maxLength={4000} required /></Field></ActionForm></Modal>)}
    </PageHeading>
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="grid min-w-0 gap-4">
        {ticket.merged_into && <Notice tone="warning">This merged conversation is read-only. <Link data-text-link="" href={`/tickets/${ticket.merged_into}`}>Open the primary conversation</Link>. The link does not grant access.</Notice>}
        {ticket.followup_of && <Notice>This is a linked follow-up. Links do not grant access to the previous conversation.</Notice>}
        <TicketSatisfaction invitations={data.satisfaction} actorId={user.id} />
        {ticket.resolution_details && <section data-panel=""><PanelHeading title="Resolution details">{staff && writable && ticket.status === 'resolved' && <Modal look="link" label="Edit" ariaLabel="Edit resolution details" title="Edit resolution details">
          <ActionForm operation="status" layout="window" actions={<SubmitButton>Save details</SubmitButton>}>{fields}<input type="hidden" name="status" value="resolved" /><Field label="Resolution details"><Textarea name="resolution_details" rows={4} maxLength={4000} required defaultValue={ticket.resolution_details} /></Field></ActionForm></Modal>}</PanelHeading><p className="article-text px-6 pb-5">{ticket.resolution_details}</p></section>}
        <section data-panel="" aria-label="Conversation" className="messages overflow-clip divide-y divide-edge">{messages.map(message => <article id={`message-${message.id}`} key={message.id} className={message.private ? 'message private-note' : 'message'}>
          <div className="grid gap-2 px-6 py-5">
            <header className="flex items-center gap-3"><InitialsAvatar id={message.author_id} name={message.author} />
              <div className="min-w-0 flex-1"><p className="flex flex-wrap items-center gap-x-2 gap-y-1"><strong className="font-medium">{message.author}</strong>{message.private && <Chip><Lock aria-hidden="true" />Private note</Chip>}</p>
                <p className="text-xs text-muted-foreground">{message.private ? 'Staff only' : message.role === 'customer' ? 'Customer' : 'Staff'} · <DateLabel date={message.created_at} time />{staff && !message.private && deliveries.some(item => item.message_id === message.id) && <> · <EmailState deliveries={deliveries.filter(item => item.message_id === message.id)} /></>}</p></div></header>
            {message.ticket_id !== ticket.id && <p className="text-xs text-muted-foreground">Preserved from a merged conversation. <Link data-text-link="" href={`/tickets/${message.ticket_id}`}>View original</Link></p>}
            {mailNotes.has(message.id) && <MailNotes notes={mailNotes.get(message.id)!} />}
            <p className="article-text">{message.body}</p>
            {files.some(file => file.message_id === message.id) && <div role="group" aria-labelledby={`downloads-${message.id}`} className="grid min-w-0 grid-cols-1 gap-2">
              <p id={`downloads-${message.id}`} className="text-sm font-medium">Attachments · {message.private ? 'Staff only' : 'Public (customer-visible)'}</p>
              <SentFiles files={files.filter(file => file.message_id === message.id).map(({ id, filename, size }) => ({ id, filename, size }))} />
            </div>}
            {writable && message.ticket_id === ticket.id && message.author_id === user.id && ticket.status !== 'closed' && <FileUpload ticket={ticket.id} message={message.id} id={randomUUID()} audience={message.private ? 'Staff only' : 'Public (customer-visible)'} />}
          </div></article>)}</section>
        {writable && <section data-panel="" aria-labelledby="reply-heading" className="divide-y divide-edge">
          <div><PanelHeading id="reply-heading" title="Reply" description={staff ? 'When email is on, the customer also gets your reply by email. Files stay here, behind sign-in.' : 'The support team sees your reply in this conversation.'} />
            <div className="px-6 pb-6"><TicketComposer key={user.id + ticket.id + ':reply'} {...composer} kind="reply" draft={drafts.find(draft => draft.kind === 'reply')} submissionId={randomUUID()} canned={canned} shared={shared} manageCanned={staff} mentionChoices={mentionChoices} filesReach={filesReach} /></div></div>
          {staff && ticket.status !== 'closed' && <Fold title={<><Lock aria-hidden="true" className="size-4 text-muted-foreground" /><span>Add a private note</span></>}><TicketComposer key={user.id + ticket.id + ':note'} {...composer} kind="note" draft={drafts.find(draft => draft.kind === 'note')} submissionId={randomUUID()} canned={canned} shared={shared} manageCanned={staff} mentionChoices={mentionChoices} /></Fold>}
        </section>}
        {!writable && <><TicketComposer key={user.id + ticket.id + ':reply'} {...composer} kind="reply" submissionId={randomUUID()} recoveryOnly />{staff && <TicketComposer key={user.id + ticket.id + ':note'} {...composer} kind="note" submissionId={randomUUID()} recoveryOnly />}</>}
      </div>
      <SidePanel label="Ticket details">
        {staff && writable && <TicketPresence ticketId={ticket.id} actorId={user.id} />}
        {staff && writable && <section className={section}><SectionHeading title="Status" />
          <TicketState ticketId={ticket.id} actorId={user.id} version={ticket.version} status={ticket.status} /></section>}
        <section className={section}><SectionHeading title="Details">{people && writable && <Modal look="link" label="Edit" ariaLabel="Edit details" title="Edit details" description="Who works on this ticket, and how soon.">
          <TicketAssign admin={user.role === 'admin'} group={ticket.group_id || ''} assignee={ticket.assignee_id || ''} priority={ticket.priority} groups={allGroups} own={groups.map(group => group.id)} teams={teams} keepsAccess={keepsAccess}>{fields}</TicketAssign></Modal>}</SectionHeading>
          <Properties items={[['Priority', words(ticket.priority)], ...(staff ? [['Group', ticket.group_name], ['Assignee', ticket.assignee && <Person key="assignee" id={ticket.assignee_id} name={ticket.assignee} />]] as [string, ReactNode][] : [])]} /></section>
        <section className={section}><SectionHeading title="Classification">{staff && writable && <Modal look="link" label="Edit" ariaLabel="Edit classification" title="Edit classification">
          <ActionForm operation="classify" layout="window" actions={<SubmitButton>Save classification</SubmitButton>}>{fields}<TicketClassification category={ticket.category} product={ticket.product} tags={ticket.tags} /></ActionForm></Modal>}</SectionHeading>
          <Properties items={[['Channel', channelLabel(ticket.channel)], ['Category', ticket.category], ['Product', ticket.product], ['Tags', ticket.tags.length > 0 && <span className="flex flex-wrap gap-1">{ticket.tags.map(tag => <Chip key={tag}>{tag}</Chip>)}</span>]]} /></section>
        <TicketSla state={data.sla} admin={user.role === 'admin'} tier={user.role === 'admin' && writable && <Modal look="link" label="Edit" ariaLabel="Edit support tier" title="Edit support tier" description="A policy for this tier applies from now on.">
          <ActionForm operation="sla-tier" layout="window" actions={<SubmitButton>Save support tier</SubmitButton>}>{fields}<Field label="Tier"><Input name="support_tier" maxLength={80} defaultValue={ticket.support_tier} /></Field></ActionForm></Modal>} tierName={staff ? ticket.support_tier : undefined} />
        {data.serviceCheck && <section className={section} aria-label="Staff service check">
          <SectionHeading title={data.serviceCheck.label} />
          <p>{`Progress: ${data.serviceCheck.outcome === 'passed' ? 'Passed' : data.serviceCheck.outcome === 'failed' ? 'Failed' : 'Not recorded'}`}</p>
          {data.serviceCheck.revision && <ActionForm operation="service-check" className="gap-3" actions={<SubmitButton variant="secondary">Save outcome</SubmitButton>}>
            {fields}
            <input type="hidden" name="settings_revision" value={data.serviceCheck.revision} />
            <input type="hidden" name="submission_id" value={randomUUID()} />
            <Field label="Record outcome" hint="The first Failed result sends this ticket to the specialist group and adds a private note."><Select name="outcome" defaultValue="" required options={[{ value: '', label: 'Choose an outcome' }, { value: 'passed', label: 'Passed' }, { value: 'failed', label: 'Failed' }]} /></Field>
          </ActionForm>}
        </section>}
        {staff && <section className={section} aria-labelledby="requester-history-heading">
          <SectionHeading id="requester-history-heading" title="Requester history" />
          {data.requesterHistory.length ? <ul className="grid gap-3">{data.requesterHistory.map(prior => <li key={prior.id} className="flex items-start justify-between gap-3">
            <Link className="min-w-0 underline-offset-4 [overflow-wrap:anywhere] hover:underline" prefetch={false} href={`/tickets/${prior.id}`}>#{prior.number} {prior.subject}</Link><Status status={prior.status} />
          </li>)}</ul> : <p className="text-muted-foreground">No other conversations.</p>}
        </section>}
        {staff && data.automation.length > 0 && <section className={section}><SectionHeading title="Automation activity" /><ul className="grid gap-2">{data.automation.map(action => <li key={action.id}><p>{action.detail}</p><p className="text-xs text-muted-foreground"><DateLabel date={action.created_at} time /></p></li>)}</ul></section>}
        {staff && <Fold title="Email recipients">
          <ul className="grid gap-2">{recipients.map(person => <li key={person.id} className="[overflow-wrap:anywhere]"><span className="text-muted-foreground">{person.kind}:</span> {person.name} ({person.email})</li>)}</ul>
          <p className="text-xs text-muted-foreground">A CC needs its own access to this ticket and an administrator’s approval. Removing a CC stops email, not the access.</p>
          {user.role === 'admin' && writable && <ActionForm operation="participant" className="gap-3" actions={<SubmitButton variant="secondary">Update CC</SubmitButton>}>{fields}
            <Field label="CC contact"><Select name="user_id" required options={[{ value: '', label: 'Choose a customer' }, ...ccChoices.map(person => ({ value: person.id, label: person.name }))]} /></Field>
            <Field label="Action"><Select name="remove" options={[{ value: 'no', label: 'Add' }, { value: 'yes', label: 'Remove' }]} /></Field></ActionForm>}
          <div className="grid gap-1"><h3 className="font-medium">Sent email</h3>{data.confirmation && <p>“We got your request”: {managedReceiptLabel[data.confirmation]}</p>}{deliveries.length === 0 && !data.confirmation ? <p className="text-muted-foreground">No email yet.</p> : deliveries.slice(0, 20).map((delivery, index) => <p key={index}>{delivery.managed_status ? managedReceiptLabel[delivery.managed_status] : delivery.state === 'accepted' ? managedReceiptLabel.accepted : words(delivery.state)}{delivery.error && `: ${delivery.error}`}</p>)}</div>
        </Fold>}
        {grants && writable && <TicketGrants session={session} ticketId={ticket.id} grants={grants} />}
        {staff && writable && <CannedReplies ticketId={ticket.id} actorId={user.id} replies={canned} />}
        {writable && ['admin', 'manager'].includes(user.role) && <MergeTicket ticketId={ticket.id} actorId={user.id} version={ticket.version} choices={mergeChoices} />}
        {staff && events.length > 0 && <Fold title={`Ticket change history (${events.length})`}><ol className="grid gap-4">{events.map(event => <li key={event.id} className="grid gap-1"><p><strong className="font-medium">{event.actor}</strong> · {event.kind.replaceAll('-', ' ')}</p><p className="text-xs text-muted-foreground"><DateLabel date={event.created_at} time /></p><ul className="grid gap-0.5 text-xs [overflow-wrap:anywhere]">{Object.entries(event.after_data).filter(([key, value]) => key !== 'version' && JSON.stringify(value) !== JSON.stringify(event.before_data[key])).map(([key, value]) => <li key={key}><span className="text-muted-foreground">{words(key)}:</span> {String(event.before_data[key] ?? 'none')} → {String(value ?? 'none')}</li>)}</ul></li>)}</ol></Fold>}
      </SidePanel>
    </div>
  </>;
}
