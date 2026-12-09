import { workspaceData, directory } from '../../../lib/resolve.ts';
import { ActionForm } from '../../forms';
import { TicketClassification } from '../../ticket-classification';
import { Shell, handlePageError, sessionToken } from '../../ui';
import Link from 'next/link';

export default async function NewTicket() {
  const session = await sessionToken();
  const { user, groups } = await workspaceData(session).catch(handlePageError);
  const people = user.role !== 'customer' ? (await directory(session)).contacts.filter(person => person.role === 'customer' && person.active) : [];
  return <Shell user={user}><Link className="back-link" href="/">← Back to inbox</Link><div className="page-heading"><div><p className="eyebrow">Let’s move it forward</p><h1>Start a conversation.</h1><p className="muted">A few details now. A clearer next step together.</p></div></div><div className="panel compose-panel"><ActionForm operation="create-ticket">
    {user.role !== 'customer' && <><label>Customer<select name="requester_id" required><option value="">Choose a customer</option>{people.map(person => <option key={person.id} value={person.id}>{person.name} — {person.email}</option>)}</select></label><label>Group<select name="group_id" required={user.role !== 'admin'}>{user.role === 'admin' && <option value="">Ungrouped triage</option>}{groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label><label>Intake channel<select name="channel" defaultValue="portal"><option value="portal">Portal / staff entry</option><option value="phone">Phone</option><option value="walk_up">Walk-up</option></select></label></>}
    <label>Subject<input name="subject" placeholder="What can we help with?" maxLength={200} required /></label><label>Priority<select name="priority" defaultValue="normal"><option value="low">Low — no rush</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></label>
    {user.role !== 'customer' && <TicketClassification />}
    <label>Tell us more<textarea name="body" rows={9} maxLength={20000} placeholder="Share what happened and what you need. Please don’t include passwords or other secrets." required /></label><p className="muted">Visible only to the requester, permitted staff and explicitly granted people or organizations. New customer tickets enter administrator triage. Files can be added to your message after creation; live email requires approved provider setup.</p><button className="primary">Create ticket ↗</button>
  </ActionForm></div></Shell>;
}
