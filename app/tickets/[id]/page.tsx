import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { cookies } from 'next/headers';
import { COMPOSER_BROWSER_COOKIE, composerBrowserToken } from '../../../lib/composer-logout-server.ts';
import { notFound, redirect } from 'next/navigation';
import { ticketData } from '../../../lib/resolve.ts';
import { TicketGrants } from '../../ticket-grants';
import { TicketComposer } from '../../ticket-composer';
import { FileUpload } from '../../file-upload';
import { AppError } from '../../../lib/security.ts';
import { ticketStatuses } from '../../../lib/lifecycle.ts';
import { ActionForm } from '../../forms';
import { TicketClassification } from '../../ticket-classification';
import { CannedReplies, MergeTicket } from '../../ticket-collaboration';
import { TicketPresence } from '../../ticket-presence';
import { TicketSla } from '../../ticket-sla';
import { TicketSatisfaction } from '../../ticket-satisfaction';
import { DateLabel, Shell, Status, handlePageError, sessionToken } from '../../ui';

const managedReceiptLabel: Record<string, string> = {
  unconfirmed: 'Awaiting managed receipt',
  queued: 'Queued for provider submission',
  accepted: 'Provider accepted — inbox receipt unverified',
  uncertain: 'Provider submission uncertain',
  rejected: 'Provider rejected the email',
  expired: 'Provider send window expired',
  conflict: 'Email key conflict — staff review required',
};

export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, session = await sessionToken();
  const browser = composerBrowserToken((await cookies()).get(COMPOSER_BROWSER_COOKIE)?.value);
  const data = await ticketData(session, id, browser ?? null).catch(error => { if (error instanceof AppError && error.status === 401) redirect(`/login?session=ended&return_to=${encodeURIComponent(`/tickets/${id}`)}`); if (error instanceof AppError && [400, 404].includes(error.status)) notFound(); return handlePageError(error); });
  const { user, ticket, composerBrowser, composerGeneration, composerOpenedAt, messages, groups, assignees, canAssign, grants, drafts, recipients, deliveries, ccChoices, files, events, canned, mentionChoices, mergeChoices } = data;
  const writable = !ticket.merged_into;
  const staff = user.role !== 'customer', people = canAssign ? { groups: user.role === 'admin' ? groups : groups.filter(group => group.id === ticket.group_id), contacts: assignees } : null;
  const fields = <><input type="hidden" name="ticket_id" value={ticket.id} /><input type="hidden" name="actor_id" value={user.id} /><input type="hidden" name="version" value={ticket.version} /></>;
  const completed = ['resolved', 'closed'].includes(ticket.status);
  const thread = messages.map((message, index) => {
    const downloads = files.filter(file => file.message_id === message.id);
    const audience = message.private ? 'Staff only' : 'Public (customer-visible)';
    const eligible = writable && ticket.status !== 'closed' && message.ticket_id === ticket.id && message.author_id === user.id && (staff || !message.private) && downloads.length < 5;
    return { message, downloads, audience, target: eligible ? { id: message.id, label: `Message #${index + 1} · ${audience}` } : null };
  });
  const attachmentTarget = (privateNote: boolean) => ticket.status === 'closed' ? undefined : thread.findLast(({ message, target }) => target && message.private === privateNote)?.target ?? null;
  return <Shell user={user} composerBrowser={composerBrowser}>
    <Link className="back-link" href="/">← Back to inbox</Link>
    {user.role === 'admin' && <p><Link href="/intake">Review isolated email triage</Link></p>}
    <div className="page-heading"><div><p className="eyebrow">Conversation #{ticket.number}</p><h1>{ticket.subject}</h1><p className="muted">{ticket.requester} · {ticket.organization || 'Individual contact'} · Created <DateLabel date={ticket.created_at} /></p></div><Status status={ticket.status} /></div>
    {ticket.merged_into && <p className="notice">This merged conversation is read-only. <Link href={`/tickets/${ticket.merged_into}`}>Open the primary conversation</Link>. The link does not grant access.</p>}
    {staff && <p><Link href="/notifications">Your private mentions</Link></p>}
    {staff && writable && <TicketPresence ticketId={ticket.id} actorId={user.id} />}
    <div className="thread-layout"><section className="thread">
      <TicketSatisfaction invitations={data.satisfaction} actorId={user.id} />
      {ticket.resolution_details && <div className="panel"><h2>Resolution details</h2><p>{ticket.resolution_details}</p></div>}
      {ticket.followup_of && <p className="notice">This is a linked follow-up. Links do not grant access to the previous conversation.</p>}
      <div className="panel messages">{thread.map(({ message, downloads, audience, target }) => <article id={`message-${message.id}`} key={message.id} className={`message ${message.private ? 'private-note' : ''}`}><header><span className="avatar">{message.author.slice(0, 1)}</span><div><strong>{message.author}</strong><small>{message.private ? 'Private note · staff only' : message.role === 'customer' ? 'Customer · public reply' : 'Staff · public reply'}</small></div><DateLabel date={message.created_at} /></header>{message.ticket_id !== ticket.id && <p className="muted">Preserved from a merged conversation. <Link href={`/tickets/${message.ticket_id}`}>View original</Link></p>}<p>{message.body}</p>
        {downloads.map(file => <p key={file.id}><a href={`/api/files/${file.id}`} aria-describedby={`audience-${file.id}`}>Download {file.filename}</a> · <span className="muted" id={`audience-${file.id}`}>{audience}</span></p>)}
        {target && <FileUpload ticket={ticket.id} message={message.id} label={target.label} id={randomUUID()} />}
      </article>)}</div>
      {writable && <div className="panel reply-panel"><h2>Keep the conversation moving.</h2><p className="muted">Replies appear in Neander Customer Help Desk. With managed email and scheduled automation enabled, Neander Customer Help Desk queues staff replies for email. Provider acceptance does not confirm inbox delivery. Files stay in Neander Customer Help Desk behind sign-in. Late requester replies create an unshared triage follow-up.</p>
        <TicketComposer key={user.id + ticket.id + ":reply"} ticketId={ticket.id} actorId={user.id} browser={composerBrowser} logoutGeneration={composerGeneration} openedAt={composerOpenedAt} version={ticket.version} kind="reply" attachmentTarget={attachmentTarget(false)} draft={drafts.find(draft => draft.kind === 'reply')} submissionId={randomUUID()} canned={canned} mentionChoices={mentionChoices} />
        {staff && ticket.status !== 'closed' && <details><summary>Add a private note</summary><TicketComposer key={user.id + ticket.id + ":note"} ticketId={ticket.id} actorId={user.id} browser={composerBrowser} logoutGeneration={composerGeneration} openedAt={composerOpenedAt} version={ticket.version} kind="note" attachmentTarget={attachmentTarget(true)} draft={drafts.find(draft => draft.kind === 'note')} submissionId={randomUUID()} canned={canned} mentionChoices={mentionChoices} /></details>}
      </div>}
      {!writable && <><TicketComposer key={user.id + ticket.id + ":reply"} ticketId={ticket.id} actorId={user.id} browser={composerBrowser} logoutGeneration={composerGeneration} openedAt={composerOpenedAt} version={ticket.version} kind="reply" submissionId={randomUUID()} recoveryOnly />{staff && <TicketComposer key={user.id + ticket.id + ":note"} ticketId={ticket.id} actorId={user.id} browser={composerBrowser} logoutGeneration={composerGeneration} openedAt={composerOpenedAt} version={ticket.version} kind="note" submissionId={randomUUID()} recoveryOnly />}</>}
    </section><aside className="ticket-details" aria-label="Ticket details">
      <TicketSla state={data.sla} admin={user.role === 'admin'} />
      {staff && <section className="panel" aria-labelledby="requester-history-heading">
        <h2 id="requester-history-heading">Requester history</h2>
        {data.requesterHistory.length ? <ul className="space-y-3 [overflow-wrap:anywhere]">
          {data.requesterHistory.map(prior => <li key={prior.id}>
            <Link className="underline" href={`/tickets/${prior.id}`}>#{prior.number} {prior.subject}</Link>
            <div><Status status={prior.status} /></div>
          </li>)}
        </ul> : <p className="muted">No accessible prior conversations.</p>}
      </section>}
      {data.serviceCheck && <section className="panel" aria-label="Staff service check">
        <h2>{data.serviceCheck.label}</h2>
        <p>{`Progress: ${data.serviceCheck.outcome === 'passed' ? 'Passed' : data.serviceCheck.outcome === 'failed' ? 'Failed' : 'Not recorded'}`}</p>
        {data.serviceCheck.revision && <ActionForm operation="service-check">
          <p className="muted">The first Failed result sends this ticket to the specialist group and adds a private note.</p>
          {fields}
          <input type="hidden" name="settings_revision" value={data.serviceCheck.revision} />
          <input type="hidden" name="submission_id" value={randomUUID()} />
          <label>Record outcome<select name="outcome" defaultValue="" required>
            <option value="" disabled>Choose an outcome</option>
            <option value="passed">Passed</option>
            <option value="failed">Failed</option>
          </select></label>
          <button className="secondary">Save outcome</button>
        </ActionForm>}
      </section>}
      {staff && data.automation.length > 0 && <section className="panel"><h2>Automation activity</h2>{data.automation.map(action => <p key={action.id}>{action.detail} · <DateLabel date={action.created_at} /></p>)}</section>}
      {user.role === 'admin' && writable && <section className="panel"><h2>Support tier</h2><ActionForm operation="sla-tier">{fields}<label>Tier<input name="support_tier" maxLength={80} defaultValue={ticket.support_tier} /></label><button className="secondary">Save support tier</button></ActionForm></section>}
      <div className="panel"><h2>Classification</h2><p>Intake: {ticket.channel.replaceAll('_', '-')}</p>{staff && writable ? <ActionForm operation="classify">{fields}<TicketClassification category={ticket.category} product={ticket.product} tags={ticket.tags} /><button className="secondary">Save classification</button></ActionForm> : <p>{[ticket.category, ticket.product, ...ticket.tags.map(tag => `#${tag}`)].filter(Boolean).join(' · ') || 'Not classified yet'}</p>}</div>
      {writable && <div className="panel"><h2>Next steps</h2><ActionForm operation="status">{fields}<input type="hidden" name="status" value={completed ? 'open' : 'resolved'} />{!completed && <label>Resolution details<textarea name="resolution_details" maxLength={4000} required /></label>}<button className="primary">{completed ? '↻ Reopen ticket' : '✓ Resolve ticket'}</button></ActionForm>
        {staff && <ActionForm operation="status">{fields}<label>Lifecycle state<select name="status" defaultValue={ticket.status}>{ticketStatuses.map(status => <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>)}</select></label><label>Resolution details<textarea name="resolution_details" maxLength={4000} defaultValue={ticket.resolution_details} /></label><p className="muted">Close and reopen windows are enforced on the server. Closing remains manual.</p><button className="secondary">Update state</button></ActionForm>}
      </div>}
      {people && writable && <div className="panel"><h2>Ticket details</h2><ActionForm operation="assign">{fields}<label>Group<select name="group_id" defaultValue={ticket.group_id || ''}>{user.role === 'admin' && <option value="">No group</option>}{people.groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label><label>Assigned to<select name="assignee_id" defaultValue={ticket.assignee_id || ''}><option value="">Unassigned</option>{people.contacts.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label><p className="muted">Assignees must belong to the selected group. Only administrators can move tickets between groups; save the new group before choosing its assignee.</p><label>Priority<select name="priority" defaultValue={ticket.priority}>{['low', 'normal', 'high', 'urgent'].map(priority => <option key={priority}>{priority}</option>)}</select></label><button className="secondary">Save details</button></ActionForm></div>}
      {staff && <div className="panel"><h2>Public email recipients</h2>{recipients.map(person => <p key={person.id}>{person.kind}: {person.name} ({person.email})</p>)}<p className="muted">To is the active requester. CC requires a separate explicit person grant and administrator approval. Organization membership is not sufficient. Removing CC stops email, not a separate access grant.</p>{user.role === 'admin' && writable && <ActionForm operation="participant">{fields}<label>CC contact<select name="user_id" required><option value="">Choose a granted contact or existing CC</option>{ccChoices.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label><label>Action<select name="remove"><option value="no">Add explicitly granted contact</option><option value="yes">Remove CC</option></select></label><button className="secondary">Update CC</button></ActionForm>}<h3>Email queue</h3>{deliveries.length === 0 ? <p>No queued mail.</p> : deliveries.map((delivery, index) => <p key={index}>{delivery.managed_status ? managedReceiptLabel[delivery.managed_status] : delivery.state === 'accepted' ? 'Provider accepted — inbox receipt unverified' : delivery.state}{delivery.error && `: ${delivery.error}`}</p>)}</div>}
      {grants && writable && <TicketGrants session={session} ticketId={ticket.id} grants={grants} />}
      {staff && writable && <CannedReplies ticketId={ticket.id} actorId={user.id} replies={canned} />}
      {writable && ['admin', 'manager'].includes(user.role) && <MergeTicket ticketId={ticket.id} actorId={user.id} version={ticket.version} choices={mergeChoices} />}
      {staff && events.length > 0 && <div className="panel"><details><summary>Ticket change history ({events.length})</summary>{events.map(event => <article key={event.id}><p><strong>{event.actor}</strong> · {event.kind.replaceAll('-', ' ')} · <DateLabel date={event.created_at} /></p><ul>{Object.entries(event.after_data).filter(([key, value]) => key !== 'version' && JSON.stringify(value) !== JSON.stringify(event.before_data[key])).map(([key, value]) => <li key={key}>{key.replaceAll('_', ' ')}: {String(event.before_data[key] ?? 'none')} → {String(value ?? 'none')}</li>)}</ul></article>)}</details></div>}
    </aside></div>
  </Shell>;
}
