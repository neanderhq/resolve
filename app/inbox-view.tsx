'use client';
import { useEffect, useOptimistic, useRef, useState, useTransition, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Popover } from 'radix-ui';
import { ArrowUpDown, Bookmark, ChevronLeft, ChevronRight, Inbox, ListFilter, Plus, Search, SearchX, Trash2, X } from 'lucide-react';
import { PanelEnter, SlideMark } from '@/components/house/motion';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { Empty, Person, TableFrame } from '@/components/ui/display';
import { Field, FieldRow } from '@/components/ui/field';
import { Checkbox, Input, Textarea } from '@/components/ui/input';
import { MultiSelect } from '@/components/house/multi-select';
import { Select } from '@/components/ui/select';
import { TabCount, tabItem, tabMark, tabTrack } from '@/components/ui/page-tabs';
import { cn } from '../lib/utils.ts';
import { inboxDefaults, inboxLink, type InboxFilters } from '../lib/inbox-link.ts';
import type { Excerpt } from '../lib/search.ts';
import type { Named, Ticket } from '../lib/resolve.ts';
import { priorities, ticketStatuses } from '../lib/ticket-options.ts';
import { ActionForm, SubmitButton, WorkspaceTitle } from './forms';
import { DateLabel, Status, channelLabel, words } from './status';

const sorts = { updated_desc: 'Recently updated', created_desc: 'Newest first', created_asc: 'Oldest first', priority_desc: 'Highest priority', number_desc: 'Ticket number' };
const channels = ['portal', 'phone', 'walk_up', 'email'];
const queues = { staff: [['open', 'All open'], ['mine', 'Assigned to you'], ['unassigned', 'Unassigned'], ['resolved', 'Resolved'], ['all', 'All tickets']], customer: [['open', 'Open'], ['resolved', 'Resolved'], ['all', 'All tickets']] };

// A status that this list can never hold is not offered.
const held = (queue: string) => ticketStatuses.filter(status => queue === 'all' || ['resolved', 'closed'].includes(status) === (queue === 'resolved'));
const count = (tickets: number) => `${tickets.toLocaleString('en-US')} ${tickets === 1 ? 'ticket' : 'tickets'}`;
const listed = (value: string) => value ? value.split(',').map(item => item.trim()) : [];

type Props = {
  actorId: string; staff: boolean; afterSetup: boolean; tickets: Ticket[]; counts: Record<string, number>; groups: Named[]; assignees: Named[];
  filters: InboxFilters; used: { category: string[]; product: string[]; tags: string[] }; views: Named[]; openView: string; total: number; /** What the same search finds in all tickets. */ everywhere: number; excerpts: Record<string, Excerpt>; page: number; pages: number; pageSize: number;
};

export function InboxView({ actorId, staff, afterSetup, tickets, counts, groups, assignees, filters, used, views, openView, total, everywhere, excerpts, page, pages, pageSize, newTicket }: Props & { newTicket: ReactNode }) {
  const router = useRouter(), [waiting, start] = useTransition();
  const tabs = queues[staff ? 'staff' : 'customer'], tab = openView || filters.queue;
  const [shownTab, showTab] = useOptimistic(tab);
  const order = openView ? tabs.length + views.findIndex(view => view.id === openView) : tabs.findIndex(([key]) => key === filters.queue);
  const go = (href: string, next = tab, replace = false) => start(() => { showTab(next); router[replace ? 'replace' : 'push'](href, { scroll: false }); });
  const change = (part: Partial<InboxFilters>) => go(inboxLink({ ...filters, ...part }), filters.queue);
  // Ticks show at once and add up, also while the list is still loading.
  const [statuses, tickStatuses] = useOptimistic(listed(filters.status)), [ranks, tickRanks] = useOptimistic(listed(filters.priority)), [tags, tickTags] = useOptimistic(listed(filters.tags));
  const tick = (key: 'status' | 'priority' | 'tags', next: string[]) => start(() => { ({ status: tickStatuses, priority: tickRanks, tags: tickTags })[key](next); router.push(inboxLink({ ...filters, status: statuses.join(','), priority: ranks.join(','), tags: tags.join(', '), [key]: next.join(key === 'tags' ? ', ' : ',') }), { scroll: false }); });
  // A saved view can name a value that no ticket has any more. It stays in the list, so it can be taken away.
  const offered = (values: string[], chosen: string[]) => [...new Set([...values, ...chosen])].sort((a, b) => a.localeCompare(b));

  // The search answers while typing. An answer that arrives late never overwrites newer text.
  const [text, setText] = useState(filters.search), [sent, setSent] = useState(filters.search), [seen, setSeen] = useState(filters.search);
  if (seen !== filters.search) { setSeen(filters.search); if (filters.search !== sent) { setText(filters.search); setSent(filters.search); } }
  useEffect(() => {
    if (text.trim() === sent) return;
    const timer = setTimeout(() => { setSent(text.trim()); change({ search: text.trim() }); }, 300);
    return () => clearTimeout(timer);
  });

  const named = (list: Named[], id: string) => list.find(item => item.id === id)?.name ?? 'Unknown';
  const chips: [keyof InboxFilters, string][] = [];
  if (filters.group) chips.push(['group', `Group: ${named(groups, filters.group)}`]);
  if (filters.assignee) chips.push(['assignee', `Assignee: ${filters.assignee === 'none' ? 'Unassigned' : named(assignees, filters.assignee)}`]);
  if (filters.channel) chips.push(['channel', `Channel: ${channelLabel(filters.channel)}`]);
  for (const key of ['category', 'product', 'tags'] as const) if (filters[key]) chips.push([key, `${words(key)}: ${filters[key]}`]);
  const narrowed = chips.length > 0 || Boolean(filters.search || filters.status || filters.priority), cleared = { ...inboxDefaults, queue: filters.queue, sort: filters.sort, page_size: filters.page_size };
  const view = views.find(item => item.id === openView), savable = !view && (narrowed || filters.sort !== inboxDefaults.sort);
  // The number of the other lists together. A status that only this list holds would hide them.
  const more = everywhere - total, lookEverywhere = () => go(inboxLink({ ...filters, queue: 'all' }), 'all');
  const [selected, setSelected] = useState<string[]>([]);
  // Only what is on the screen can be selected. A ticket that leaves the list leaves the selection for good.
  const selectable = tickets.filter(ticket => !ticket.merged_into), chosen = selectable.filter(ticket => selected.includes(ticket.id));
  if (chosen.length !== selected.length) setSelected(chosen.map(ticket => ticket.id));
  const all = useRef<HTMLInputElement>(null), some = chosen.length > 0 && chosen.length < selectable.length;
  useEffect(() => { if (all.current) all.current.indeterminate = some; });
  const amount = count(total), heading = chosen.length ? `${chosen.length} of ${total.toLocaleString('en-US')} selected` : amount;
  const tabLink = (key: string, label: string, href: string, count?: number) => <Link key={key} href={href} scroll={false} data-queue={key} className={tabItem} aria-current={shownTab === key ? 'page' : undefined}
    aria-label={count === undefined ? label : `${label}, ${count}`} onClick={event => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); go(href, key); }}>{label}{count !== undefined && <TabCount value={count} />}</Link>;
  const filter = (key: keyof InboxFilters, label: string, any: string, options: [string, string][]) => <Field label={label}><Select value={filters[key]} onValueChange={value => change({ [key]: value })} options={[{ value: '', label: any }, ...options.map(([value, name]) => ({ value: value, label: name }))]} /></Field>;

  return <>
    <div data-page-heading=""><div><WorkspaceTitle afterSetup={afterSetup}>Tickets</WorkspaceTitle><p>{staff ? 'Requests from your customers, and who answers them.' : 'Your requests and the conversations shared with you.'}</p></div>
      <div data-heading-actions=""><Modal drawer at="ticket" look="default" label="New ticket" icon={<Plus aria-hidden="true" />} title="New ticket" description={staff ? 'Record a request for a customer.' : 'Tell us what happened. We answer in the same conversation.'}>{newTicket}</Modal></div></div>

    <div>
      <div className="mb-4 max-w-full overflow-x-auto [scrollbar-width:none]"><nav aria-label="Ticket queues" data-slide-track="" className={tabTrack}>
        <SlideMark className={tabMark} />
        {tabs.map(([key, label]) => tabLink(key, label, inboxLink({ ...(view ? inboxDefaults : filters), queue: key, ...(view ? {} : { status: listed(filters.status).filter(status => (held(key) as string[]).includes(status)).join(',') }) }), counts[key]))}
        {views.map(item => tabLink(item.id, item.name, `/?view=${item.id}`))}
      </nav></div>

      <div className="@container"><div className="mb-4 flex flex-wrap items-center gap-2" role="search">
        <label className={cn('relative min-w-0 flex-1 basis-40 max-sm:order-1 max-sm:basis-[calc(100%-104px)]', savable || view ? '@max-[56rem]:sm:basis-full' : '@max-[48rem]:sm:basis-full')}><span className="sr-only">Search tickets</span>
          <Search aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 my-auto size-4 text-muted-foreground" />
          <Input type="search" name="search" value={text} maxLength={200} placeholder="Search tickets and messages" className="ps-9" onChange={event => setText(event.target.value)} /></label>
        <MultiSelect label="Status" all="All statuses" many="statuses" className="w-40 @max-[56rem]:sm:w-0 @max-[56rem]:sm:flex-1 @max-[56rem]:sm:min-w-32 max-sm:order-4 max-sm:w-0 max-sm:flex-1" options={held(filters.queue).map(value => ({ value, label: words(value) }))} value={statuses} onChange={next => tick('status', next)} />
        <MultiSelect label="Priority" all="All priorities" many="priorities" className="w-36 @max-[56rem]:sm:w-0 @max-[56rem]:sm:flex-1 @max-[56rem]:sm:min-w-30 max-sm:order-4 max-sm:w-0 max-sm:flex-1" options={priorities.map(value => ({ value, label: words(value) }))} value={ranks} onChange={next => tick('priority', next)} />
        {/* On a phone the order and the filters are small buttons beside the search. */}
        <label className="relative @max-[56rem]:sm:min-w-38 @max-[56rem]:sm:flex-1 max-sm:order-2"><span className="sr-only">Sort by</span><Select name="sort" value={filters.sort} className="w-44 @max-[56rem]:sm:w-full max-sm:w-11 max-sm:[&_[data-slot=select-trigger]>*]:opacity-0" onValueChange={value => change({ sort: value })} options={Object.entries(sorts).map(([value, name]) => ({ value, label: name }))} />
          <ArrowUpDown aria-hidden="true" className="pointer-events-none absolute inset-0 m-auto size-4 sm:hidden" /></label>
        <Popover.Root>
          <Popover.Trigger asChild><Button type="button" variant="secondary" className="max-md:h-11 max-sm:order-3 max-sm:min-w-11 max-sm:px-2"><ListFilter aria-hidden="true" /><span className="max-sm:sr-only">Filters</span>{chips.length > 0 && <TabCount value={chips.length} />}</Button></Popover.Trigger>
          <Popover.Portal><Popover.Content data-motion="popup" align="start" sideOffset={6} collisionPadding={12} aria-label="Filters"
            className="z-40 grid max-h-(--radix-popover-content-available-height) w-[min(30rem,calc(100vw-24px))] origin-(--radix-popover-content-transform-origin) gap-4 overflow-y-auto rounded-xl border border-edge bg-popover p-4 text-popover-foreground shadow-lg outline-none">
            <FieldRow>
              {staff && filter('group', 'Group queue', 'All groups', groups.map(item => [item.id, item.name]))}
              {staff && filter('assignee', 'Assignee', 'Anyone', [['none', 'Unassigned'], ...assignees.map((item): [string, string] => [item.id, item.name])])}
              {filter('channel', 'Channel', 'Any channel', channels.map(value => [value, channelLabel(value)]))}
              {filter('category', 'Category', 'Any category', offered(used.category, [filters.category].filter(Boolean)).map(value => [value, value]))}
              {filter('product', 'Product', 'Any product', offered(used.product, [filters.product].filter(Boolean)).map(value => [value, value]))}
              <Field label="Tags"><MultiSelect label="Tags" all="Any tag" many="tags" className="w-full" options={offered(used.tags, tags).map(value => ({ value, label: value }))} value={tags} onChange={next => tick('tags', next)} /></Field>
            </FieldRow>
          </Popover.Content></Popover.Portal>
        </Popover.Root>
        {savable && <Modal label="Save view" icon={<Bookmark aria-hidden="true" />} className="max-md:h-11 max-sm:order-5" title="Save view" description="Keep these filters and this order as a tab. Only you see it.">
          <ActionForm operation="save-view" layout="window" actions={<SubmitButton>Save view</SubmitButton>}>
            <input type="hidden" name="actor_id" value={actorId} />{Object.entries(filters).map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}
            <Field label="View name" hint="A view you already have with this name is replaced."><Input name="name" required maxLength={80} placeholder="My follow-ups" /></Field>
          </ActionForm></Modal>}
        {view && <Modal label="Delete view" icon={<Trash2 aria-hidden="true" />} className="max-md:h-11 max-sm:order-5" title={`Delete “${view.name}”?`} description="Only the saved view goes. Its tickets stay as they are.">
          <ActionForm operation="delete-view" follow layout="window" actions={<SubmitButton variant="destructive" pending="Deleting…">Delete view</SubmitButton>}><input type="hidden" name="id" value={view.id} /></ActionForm></Modal>}
      </div></div>
      {chips.length > 0 && <div data-content-enter="" className="mb-3 flex flex-wrap items-center gap-2">
        {chips.map(([key, label]) => <button key={key} type="button" aria-label={`Remove filter ${label}`} onClick={() => change({ [key]: '' })} className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-full bg-muted ps-3 pe-2 text-xs font-medium transition-colors hover:bg-[color-mix(in_srgb,var(--foreground)_12%,transparent)]"><span className="truncate">{label}</span><X aria-hidden="true" className="size-3.5 shrink-0" /></button>)}
        <button type="button" data-text-link="" className="h-7 px-1 text-xs" onClick={() => { setText(''); setSent(''); go(inboxLink(cleared), filters.queue); }}>Clear filters</button>
      </div>}

      <div data-refreshing={waiting} aria-busy={waiting}><PanelEnter order={order}>
        <p role="status" className="sr-only">{heading}</p>
        <div className="@container"><TableFrame label="Tickets" after={!tickets.length && (narrowed
          ? more > 0 ? <Empty icon={SearchX} title="Nothing in this list" action={<Button type="button" variant="secondary" onClick={lookEverywhere}>{`Show ${more} in All tickets`}</Button>}>The search found {more === 1 ? 'one ticket' : `${more} tickets`} elsewhere.</Empty>
          : <Empty icon={SearchX} title="No matching tickets" action={<Button type="button" variant="secondary" onClick={() => { setText(''); setSent(''); go(inboxLink(cleared), filters.queue); }}>Clear filters</Button>}>Try another search or clear your filters.</Empty>
          : <Empty icon={Inbox} title={filters.queue === 'open' ? 'No open tickets' : 'No tickets here'}>{filters.queue === 'open' ? 'New requests appear here.' : 'No ticket is in this list right now.'}</Empty>)}>
          <thead><tr>
            {staff && <th className="w-10"><Checkbox ref={all} aria-label="Select all tickets on this page" className="block" disabled={!selectable.length} checked={selectable.length > 0 && chosen.length === selectable.length} onChange={event => setSelected(event.target.checked ? selectable.map(ticket => ticket.id) : [])} /></th>}
            <th className="whitespace-nowrap tabular-nums">{heading}{!chosen.length && more > 0 && <> · <button type="button" data-text-link="" onClick={lookEverywhere}>{more.toLocaleString('en-US')} more in All tickets</button></>}</th><th className="max-sm:hidden">Status</th><th className="@max-[43rem]:hidden">Priority</th><th className="@max-[55rem]:hidden">Assignee</th><th className="max-md:hidden">Updated</th><th className="w-12"><span className="sr-only">Open</span></th>
          </tr></thead>
          <tbody>{tickets.map(ticket => <tr key={ticket.id} data-row="">
            {staff && <td className="align-top sm:align-middle"><Checkbox aria-label={`Select ticket #${ticket.number}`} className="block" disabled={Boolean(ticket.merged_into)} checked={selected.includes(ticket.id)} onChange={event => setSelected(event.target.checked ? [...selected, ticket.id] : selected.filter(id => id !== ticket.id))} /></td>}
            <td className="w-full max-w-0 min-w-48"><Link prefetch={false} href={`/tickets/${ticket.id}${excerpts[ticket.id] ? `#message-${excerpts[ticket.id].message}` : ''}`} data-row-link="" title={ticket.subject} className="ticket-row block truncate max-sm:line-clamp-2 max-sm:whitespace-normal">{ticket.subject}</Link>
              <p className="truncate text-xs text-muted-foreground">{[`#${ticket.number}`, ticket.requester, ticket.organization, ticket.group_name, ticket.merged_into && 'Merged'].filter(Boolean).join(' · ')}</p>
              {excerpts[ticket.id] && <p data-excerpt="" className="mt-1 truncate text-xs text-muted-foreground max-sm:line-clamp-2 max-sm:whitespace-normal">{excerpts[ticket.id].before}<mark className="rounded-sm bg-[color-mix(in_srgb,var(--primary)_16%,transparent)] px-0.5 text-foreground">{excerpts[ticket.id].hit}</mark>{excerpts[ticket.id].after}</p>}
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground sm:hidden"><Status status={ticket.status} />{words(ticket.priority)}<span className="whitespace-nowrap"><DateLabel date={ticket.updated_at} /></span></div></td>
            <td className="max-sm:hidden"><Status status={ticket.status} /></td><td className="@max-[43rem]:hidden">{words(ticket.priority)}</td>
            <td className="max-w-44 whitespace-nowrap @max-[55rem]:hidden">{ticket.assignee ? <Person id={ticket.assignee_id} name={ticket.assignee} /> : <span className="text-muted-foreground">Unassigned</span>}</td>
            <td className="text-muted-foreground max-md:hidden"><DateLabel date={ticket.updated_at} /></td><td><ChevronRight aria-hidden="true" className="ms-auto size-4 text-muted-foreground" /></td>
          </tr>)}</tbody>
        </TableFrame></div>
        {total > 25 && <nav aria-label="Ticket pages" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-muted-foreground">
          <label className="flex items-center gap-2 whitespace-nowrap">Tickets per page<Select value={filters.page_size} className="w-20" onValueChange={value => change({ page_size: value })} options={[...['25', '50', '100'].map(size => ({ value: size, label: size }))]} /></label>
          <div className="flex items-center gap-2"><p aria-live="polite" className="me-2 whitespace-nowrap tabular-nums">{(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}</p>
            <PageStep label="Previous" href={page > 1 ? inboxLink(filters, page - 1) : ''} go={go} /><PageStep label="Next" href={page < pages ? inboxLink(filters, page + 1) : ''} go={go} /></div>
        </nav>}
      </PanelEnter></div>
    </div>
    {staff && <BulkBar chosen={chosen} actorId={actorId} assignees={assignees} clear={() => { setSelected([]); return all.current; }} />}
  </>;
}

function PageStep({ label, href, go }: { label: 'Previous' | 'Next'; href: string; go: (href: string) => void }) {
  const inner: ReactNode = label === 'Next' ? <>Next<ChevronRight aria-hidden="true" /></> : <><ChevronLeft aria-hidden="true" />Previous</>;
  if (!href) return <Button type="button" variant="secondary" disabled>{inner}</Button>;
  return <Button variant="secondary" asChild><Link href={href} onClick={event => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); go(href); window.scrollTo({ top: 0 }); }}>{inner}</Link></Button>;
}

/** What can be done with the ticked tickets. It floats over the end of the page while something is ticked. */
function BulkBar({ chosen, actorId, assignees, clear }: { chosen: Ticket[]; actorId: string; assignees: Named[]; clear: () => HTMLElement | null }) {
  const open = chosen.length > 0, [last, setLast] = useState(1);
  // The last number stays readable while the bar slides away.
  if (open && last !== chosen.length) setLast(chosen.length);
  const leave = () => {
    const next = clear();
    // The bar takes its button away, so the keyboard goes back to the list.
    setTimeout(() => { if (document.activeElement === document.body || document.activeElement?.closest('[data-bulk-bar]')) next?.focus({ preventScroll: true }); }, 260);
  };
  useEffect(() => {
    if (!open) return;
    const pressed = (event: KeyboardEvent) => {
      const typing = event.target instanceof HTMLInputElement && event.target.type === 'search' && event.target.value;
      if (event.key === 'Escape' && !event.defaultPrevented && !typing && !document.querySelector('[role=dialog], [role=alertdialog], [role=menu], [role=listbox]')) leave();
    };
    window.addEventListener('keydown', pressed);
    return () => window.removeEventListener('keydown', pressed);
  });
  return <>
    <div aria-hidden="true" data-bulk-space="" hidden={!open} />
    <div className="flex justify-center"><div data-bulk-bar="" data-open={open} role="group" aria-label="Selected tickets" inert={!open}>
      <p>{count(last)}</p>
      <BulkUpdate done={leave} actorId={actorId} chosen={chosen} amount={count(last)} assignees={assignees} />
      <Button type="button" variant="ghost" size="icon" aria-label="Clear selection" onClick={leave}><X aria-hidden="true" /></Button>
    </div></div>
  </>;
}

function BulkUpdate({ done, actorId, chosen, amount, assignees }: { done: () => void; actorId: string; chosen: Ticket[]; amount: string; assignees: Named[] }) {
  const router = useRouter(), [field, setField] = useState('priority'), [priority, setPriority] = useState<string>(priorities[0]), [status, setStatus] = useState<string>(ticketStatuses[0]), [person, setPerson] = useState('');
  const told = field === 'priority' ? `Priority of ${amount} set to ${words(priority)}` : field === 'status' ? `Status of ${amount} set to ${words(status)}`
    : person ? `${amount} assigned to ${assignees.find(item => item.id === person)?.name}` : `${amount} left without an assignee`;
  return <Modal label="Update" title={`Update ${amount}`} description="All of them change together, or none do.">
    <ActionForm operation="bulk-update" done={told} onSaved={done} onRefused={() => router.refresh()} layout="window" actions={<SubmitButton>{`Apply to ${amount}`}</SubmitButton>}>
      <input type="hidden" name="actor_id" value={actorId} /><input type="hidden" name="tickets" value={JSON.stringify(chosen.map(ticket => ({ id: ticket.id, version: ticket.version })))} />
      <Field label="Change"><Select name="field" value={field} onValueChange={setField} options={[{ value: 'priority', label: 'Priority' }, { value: 'status', label: 'Status' }, { value: 'assignment', label: 'Assignment (keep each group)' }]} /></Field>
      {field === 'priority' && <Field label="New priority"><Select name="priority" value={priority} onValueChange={setPriority} options={priorities.map(value => ({ value, label: words(value) }))} /></Field>}
      {field === 'status' && <><Field label="New status"><Select name="status" value={status} onValueChange={setStatus} options={ticketStatuses.map(value => ({ value, label: words(value) }))} /></Field>
        {status === 'resolved' && <Field label="Resolution details"><Textarea name="resolution_details" required maxLength={4000} /></Field>}</>}
      {field === 'assignment' && <Field label="Assign all to" hint="The person must belong to the group of every selected ticket."><Select name="assignee_id" value={person} onValueChange={setPerson} options={[{ value: '', label: 'Unassigned' }, ...assignees.map(item => ({ value: item.id, label: item.name }))]} /></Field>}
    </ActionForm></Modal>;
}
