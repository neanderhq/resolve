import Link from 'next/link';
import { workspaceData } from '../lib/resolve.ts';
import { channels, pageSizes, priorities, sorts, workspaceHref } from '../lib/workspace.ts';
import { ticketStatuses } from '../lib/lifecycle.ts';
import { ActionForm, WorkspaceTitle } from './forms';
import { WorkspaceTickets } from './workspace-tickets';
import { Shell, SignIn, sessionToken, handlePageError } from './ui';

export const dynamic = 'force-dynamic';
export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await sessionToken();
  if (!session) return <SignIn />;
  const query = await searchParams;
  const { user, tickets, counts, groups, filters, views, total, page, pages, pageSize, assignees } = await workspaceData(session, query).catch(handlePageError);
  const staff = user.role !== 'customer';
  const tabs = staff ? [['open', 'All open'], ['mine', 'Assigned to you'], ['unassigned', 'Unassigned'], ['resolved', 'Resolved'], ['all', 'All tickets']] : [['open', 'Open'], ['resolved', 'Resolved'], ['all', 'All tickets']];
  return <Shell user={user}>
    {staff && <p><Link href="/notifications">Your private mentions ↗</Link></p>}
    <div className="page-heading"><div><p className="eyebrow">A fresh perspective on support</p><WorkspaceTitle afterSetup={query.setup === 'complete'}>{staff ? 'Your inbox. A little clearer.' : 'How can we help?'}</WorkspaceTitle><p className="muted">{staff ? 'Keep the conversation moving. Every request starts here.' : 'Create a request, follow the conversation, and find your next step.'}</p></div><Link className="primary button" href="/tickets/new">＋ New ticket</Link></div>
    <section className="stat-grid" aria-label="Ticket summary"><div className="stat-card"><span className="stat-icon mint">▤</span><p>Open tickets</p><strong>{counts.open}</strong><small>In your permitted group scope</small></div><div className="stat-card"><span className="stat-icon lilac">↗</span><p>{staff ? 'Assigned to you' : 'Resolved tickets'}</p><strong>{staff ? counts.mine : counts.resolved}</strong><small>{staff ? 'New, open or pending customer tickets' : 'A little more sorted'}</small></div><div className="stat-card"><span className="stat-icon sand">✓</span><p>{staff ? 'Resolved tickets' : 'Your workspace'}</p><strong className={staff ? '' : 'business-stat'}>{staff ? counts.resolved : user.business_name}</strong><small>{staff ? 'Progress worth celebrating' : 'Private to your business'}</small></div></section>
    <section className="panel workspace-controls" aria-label="Filter conversations">
      <form method="get" className="workspace-filters"><input type="hidden" name="queue" value={filters.queue} />
        <div className="workspace-filter-search">
          <label>Search tickets<input name="search" defaultValue={filters.search} maxLength={200} placeholder="Subject or ticket number" /></label>
          {staff && <label>Group queue<select name="group" defaultValue={filters.group}><option value="">All groups</option>{groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select></label>}
          {staff && <label>Assignee<select name="assignee" defaultValue={filters.assignee}><option value="">Anyone</option><option value="none">Unassigned</option>{assignees.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>}
        </div>
        <div className="workspace-filter-grid">
          <label>Status<select name="status" defaultValue={filters.status}><option value="">Any status</option>{ticketStatuses.map(status => <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>)}</select></label>
          <label>Priority<select name="priority" defaultValue={filters.priority}><option value="">Any priority</option>{priorities.map(priority => <option key={priority}>{priority}</option>)}</select></label>
          <label>Intake channel<select name="channel" defaultValue={filters.channel}><option value="">Any channel</option>{channels.map(channel => <option key={channel} value={channel}>{channel.replaceAll('_', '-')}</option>)}</select></label>
          <label>Category<input name="category" defaultValue={filters.category} maxLength={80} /></label>
          <label>Product<input name="product" defaultValue={filters.product} maxLength={80} /></label>
          <label>Tags<input name="tags" defaultValue={filters.tags} maxLength={2000} aria-describedby="inbox-tags-help" /></label>
          <p id="inbox-tags-help" className="filter-help">Separate tags with commas. Tickets must match all tags exactly, including spaces and hyphens.</p>
        </div>
        <div className="workspace-filter-footer">
          <div className="filter-display-options">
            <label>Sort by<select name="sort" defaultValue={filters.sort}>{sorts.map(sort => <option key={sort} value={sort}>{({ updated_desc: 'Recently updated', created_desc: 'Newest first', created_asc: 'Oldest first', priority_desc: 'Highest priority', number_desc: 'Ticket number' })[sort]}</option>)}</select></label>
            <label>Tickets per page<select name="page_size" defaultValue={filters.page_size}>{pageSizes.map(size => <option key={size}>{size}</option>)}</select></label>
          </div>
          <div className="filter-actions"><button className="primary">Apply filters</button>{staff && <button className="secondary">Apply group</button>}<Link className="secondary button" href="/">Reset</Link></div>
        </div>
      </form>
      <details><summary className="saved-views-trigger">My saved views ({views.length})</summary><div className="saved-views">{views.map(view => <div key={view.id}><Link href={`/?view=${view.id}`}>{view.name} ↗</Link><ActionForm operation="delete-view"><input type="hidden" name="id" value={view.id} /><button className="text-button" aria-label={`Delete saved view ${view.name}`}>Delete</button></ActionForm></div>)}</div><ActionForm operation="save-view" className="inline-form"><input type="hidden" name="actor_id" value={user.id} />{Object.entries(filters).map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}<label>Save current filters and sorting as<input name="name" required maxLength={80} placeholder="My follow-ups" /></label><button className="secondary">Save view</button></ActionForm><p className="muted">Views are private to your account. Saving the same name replaces its filters. Access is checked again every time you open one.</p></details>
    </section>
    <section className="inbox panel"><div className="section-heading"><div><h2>{staff ? 'Conversations' : 'Your conversations'}</h2><p className="muted">{staff ? 'Only tickets permitted by your groups or explicit access grants.' : 'Your requests and explicitly shared conversations. Organization membership alone does not grant access.'}</p></div><span className="outline-tag">{total} matching</span></div>
      <nav className="tabs" aria-label="Ticket queues">{tabs.map(([key, label]) => <Link key={key} className={filters.queue === key ? 'active' : ''} href={workspaceHref({ ...filters, queue: key as typeof filters.queue })}>{label}{counts[key] !== undefined && <span>{counts[key]}</span>}</Link>)}</nav>
      {tickets.length ? <WorkspaceTickets tickets={tickets} actorId={user.id} staff={staff} assignees={assignees} /> : <div className="empty-state"><span>✳</span>{filters.tags ? <><h3>No tickets match these filters.</h3><p>Tags must match exactly: “sample import” does not find “sample-import”. Check spaces and hyphens, and separate tags with commas.</p></> : <><h3>A little breathing room.</h3><p>No tickets in this view. Adjust your filters or start a new conversation.</p></>}<Link href="/tickets/new">Create a ticket ↗</Link></div>}
      <nav className="pagination" aria-label="Ticket pages">{page > 1 ? <Link className="secondary button" href={workspaceHref(filters, page - 1)}>← Previous</Link> : <span />}<p aria-live="polite">{total ? `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)}` : '0'} of {total} · Page {page} of {pages}</p>{page < pages ? <Link className="secondary button" href={workspaceHref(filters, page + 1)}>Next →</Link> : <span />}</nav>
    </section><div className="bottom-note"><span>✧</span><p>Behind every ticket is a person. You’ve got this.</p><span>Neander Customer Help Desk · {new Date().getUTCFullYear()}</span></div>
  </Shell>;
}
