'use client';
import { useState } from 'react';
import Link from 'next/link';
import type { Ticket, Named } from '../lib/resolve.ts';
import { priorities, ticketStatuses } from '../lib/ticket-options.ts';
import { ActionForm } from './forms';

export function WorkspaceTickets({ tickets, actorId, staff, assignees }: { tickets: Ticket[]; actorId: string; staff: boolean; assignees: Named[] }) {
  const [selected, setSelected] = useState<string[]>([]), [field, setField] = useState('priority');
  const selectable = tickets.filter(ticket => !ticket.merged_into);
  return <>
    {staff && selectable.length > 0 && <div className="bulk-toolbar">
      <label className="ticket-choice"><input type="checkbox" aria-label="Select all tickets on this page" checked={selected.length === selectable.length} onChange={event => setSelected(event.target.checked ? selectable.map(ticket => ticket.id) : [])} />Select page</label>
      <details><summary>Update selected tickets ({selected.length})</summary><ActionForm operation="bulk-update">
        <input type="hidden" name="actor_id" value={actorId} />
        <input type="hidden" name="tickets" value={JSON.stringify(tickets.filter(ticket => selected.includes(ticket.id)).map(ticket => ({ id: ticket.id, version: ticket.version })))} />
        <label>Change<select name="field" value={field} onChange={event => setField(event.target.value)}><option value="priority">Priority</option><option value="status">Status</option><option value="assignment">Assignment (keep each group)</option></select></label>
        {field === 'priority' && <label>New priority<select name="priority">{priorities.map(priority => <option key={priority}>{priority}</option>)}</select></label>}
        {field === 'status' && <><label>New status<select name="status">{ticketStatuses.map(status => <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>)}</select></label><label>Resolution details (required when resolving)<textarea name="resolution_details" maxLength={4000} /></label></>}
        {field === 'assignment' && <label>Assign all to<select name="assignee_id"><option value="">Unassigned</option>{assignees.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>}
        <p className="muted">All selected tickets change together or none do. If any ticket changed since this page loaded, reload and review your selection. Assignment requires membership in every selected ticket’s group.</p>
        <button className="primary" disabled={!selected.length}>Apply to {selected.length} tickets</button>
      </ActionForm></details>
    </div>}
    <div className="ticket-list">{tickets.map(ticket => <div className="selectable-ticket" key={ticket.id}>
      {staff && <label className="ticket-choice"><input type="checkbox" aria-label={`Select ticket #${ticket.number}`} disabled={Boolean(ticket.merged_into)} checked={selected.includes(ticket.id)} onChange={event => setSelected(event.target.checked ? [...selected, ticket.id] : selected.filter(id => id !== ticket.id))} />{ticket.merged_into && <span className="muted">Merged</span>}</label>}
      <Link href={`/tickets/${ticket.id}`} className="ticket-row">
        <span className="ticket-avatar">{ticket.requester.slice(0, 1)}</span><div className="ticket-main"><div><span className="ticket-number">#{ticket.number}</span><strong title={ticket.subject}>{ticket.subject}</strong></div><p>{ticket.requester} <span>·</span> {ticket.organization || 'Individual contact'} {ticket.group_name && <> <span>·</span> {ticket.group_name}</>} <span>·</span> {ticket.channel.replaceAll('_', '-')}</p>{(ticket.category || ticket.product || ticket.tags.length > 0) && <p>{[ticket.category, ticket.product, ...ticket.tags.map(tag => `#${tag}`)].filter(Boolean).join(' · ')}</p>}</div>
        <span className={`priority ${ticket.priority}`}>{ticket.priority}</span><span className={`status ${ticket.status}`}><span />{ticket.status.charAt(0).toUpperCase() + ticket.status.slice(1).replaceAll('_', ' ')}</span><div className="ticket-meta"><span>{ticket.assignee || 'Unassigned'}</span><time dateTime={ticket.updated_at.toISOString()}>{ticket.updated_at.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })} UTC</time></div><span className="row-arrow">↗</span>
      </Link>
    </div>)}</div>
  </>;
}
