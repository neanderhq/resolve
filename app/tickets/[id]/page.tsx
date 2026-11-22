import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ticketData } from '../../../lib/resolve.ts';
import { TicketGrants } from '../../ticket-grants';
import { TicketComposer } from '../../ticket-composer';
import { FileUpload } from '../../file-upload';
import { AppError } from '../../../lib/security.ts';
import { ticketStatuses } from '../../../lib/lifecycle.ts';
import { ActionForm } from '../../forms';
import { DateLabel, Shell, Status, handlePageError, sessionToken } from '../../ui';

export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, session = await sessionToken();
  const data = await ticketData(session, id).catch(error => { if (error instanceof AppError && [400, 404].includes(error.status)) notFound(); return handlePageError(error); });
  const { user, ticket, messages, groups, assignees, canAssign, grants, drafts, recipients, deliveries, ccChoices, files } = data;
  const staff = user.role !== 'customer', people = canAssign ? { groups: user.role === 'admin' ? groups : groups.filter(group => group.id === ticket.group_id), contacts: assignees } : null;
  const fields = <><input type="hidden" name="ticket_id" value={ticket.id} /><input type="hidden" name="actor_id" value={user.id} /><input type="hidden" name="version" value={ticket.version} /></>;
  const completed = ['resolved', 'closed'].includes(ticket.status);
  return <Shell user={user}>
    <Link className="back-link" href="/">← Back to inbox</Link>
    {user.role === 'admin' && <p><Link href="/intake">Review isolated email triage</Link></p>}
    <div className="page-heading"><div><p className="eyebrow">CONVERSATION #{ticket.number}</p><h1>{ticket.subject}</h1><p className="muted">{ticket.requester} · {ticket.organization || 'Individual contact'} · Created <DateLabel date={ticket.created_at} /></p></div><Status status={ticket.status} /></div>
    <div className="thread-layout"><section className="thread">
      {ticket.resolution_details && <div className="panel"><h2>Resolution details</h2><p>{ticket.resolution_details}</p></div>}
      {ticket.followup_of && <p className="notice">This is a linked follow-up. Links do not grant access to the previous conversation.</p>}
      <div className="panel messages">{messages.map(message => <article key={message.id} className={`message ${message.private ? 'private-note' : ''}`}><header><span className="avatar">{message.author.slice(0, 1)}</span><div><strong>{message.author}</strong><small>{message.private ? 'Private note · staff only' : message.role === 'customer' ? 'Customer · public reply' : 'Staff · public reply'}</small></div><DateLabel date={message.created_at} /></header><p>{message.body}</p>{files.filter(file => file.message_id === message.id).map(file => <p key={file.id}><a href={`/api/files/${file.id}`}>Download {file.filename}</a></p>)}{message.author_id === user.id && ticket.status !== 'closed' && <FileUpload ticket={ticket.id} message={message.id} id={randomUUID()} />}</article>)}</div>
      <div className="panel reply-panel"><h2>Keep the conversation moving.</h2><p className="muted">Replies appear in Resolve. Staff replies are queued for operator dispatch when the provider is configured. Provider acceptance or reported delivery is not proof of inbox receipt. Files stay in Resolve behind sign-in. Late requester replies create an unshared triage follow-up.</p>
        <TicketComposer ticketId={ticket.id} actorId={user.id} version={ticket.version} kind="reply" draft={drafts.find(draft => draft.kind === 'reply')} submissionId={randomUUID()} />
        {staff && ticket.status !== 'closed' && <details><summary>Add a private note</summary><TicketComposer ticketId={ticket.id} actorId={user.id} version={ticket.version} kind="note" draft={drafts.find(draft => draft.kind === 'note')} submissionId={randomUUID()} /></details>}
      </div>
    </section><aside className="ticket-details">
      <div className="panel"><h2>Next steps</h2><ActionForm operation="status">{fields}<input type="hidden" name="status" value={completed ? 'open' : 'resolved'} />{!completed && <label>Resolution details<textarea name="resolution_details" maxLength={4000} required /></label>}<button className="primary">{completed ? '↻ Reopen ticket' : '✓ Resolve ticket'}</button></ActionForm>
        {staff && <ActionForm operation="status">{fields}<label>Lifecycle state<select name="status" defaultValue={ticket.status}>{ticketStatuses.map(status => <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>)}</select></label><label>Resolution details<textarea name="resolution_details" maxLength={4000} defaultValue={ticket.resolution_details} /></label><p className="muted">Close and reopen windows are enforced on the server. Closing is manual; no scheduler is connected.</p><button className="secondary">Update state</button></ActionForm>}
      </div>
      {people && <div className="panel"><h2>Ticket details</h2><ActionForm operation="assign">{fields}<label>Group<select name="group_id" defaultValue={ticket.group_id || ''}>{user.role === 'admin' && <option value="">No group</option>}{people.groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label><label>Assigned to<select name="assignee_id" defaultValue={ticket.assignee_id || ''}><option value="">Unassigned</option>{people.contacts.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label><p className="muted">Assignees must belong to the selected group. Only administrators can move tickets between groups; save the new group before choosing its assignee.</p><label>Priority<select name="priority" defaultValue={ticket.priority}>{['low', 'normal', 'high', 'urgent'].map(priority => <option key={priority}>{priority}</option>)}</select></label><button className="secondary">Save details</button></ActionForm></div>}
      {staff && <div className="panel"><h2>Public email recipients</h2>{recipients.map(person => <p key={person.id}>{person.kind}: {person.name} ({person.email})</p>)}<p className="muted">To is the active requester. CC requires a separate explicit person grant and administrator approval. Organization membership is not sufficient. Removing CC stops email, not a separate access grant.</p>{user.role === 'admin' && <ActionForm operation="participant">{fields}<label>CC contact<select name="user_id" required><option value="">Choose a granted contact or existing CC</option>{ccChoices.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label><label>Action<select name="remove"><option value="no">Add explicitly granted contact</option><option value="yes">Remove CC</option></select></label><button className="secondary">Update CC</button></ActionForm>}<h3>Email queue</h3>{deliveries.length === 0 ? <p>No queued mail.</p> : deliveries.map((delivery, index) => <p key={index}>{delivery.state === 'accepted' ? 'Provider accepted — inbox receipt unverified' : delivery.state}{delivery.error && `: ${delivery.error}`}</p>)}</div>}
      {grants && <TicketGrants session={session} ticketId={ticket.id} grants={grants} />}
    </aside></div>
  </Shell>;
}
