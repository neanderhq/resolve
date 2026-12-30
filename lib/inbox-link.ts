/** The address of one inbox view. Only choices that differ from the plain inbox are written. */
export type InboxFilters = Record<'queue' | 'group' | 'status' | 'priority' | 'assignee' | 'category' | 'product' | 'tags' | 'channel' | 'search' | 'sort' | 'page_size', string>;
export const inboxDefaults: InboxFilters = { queue: 'open', group: '', status: '', priority: '', assignee: '', category: '', product: '', tags: '', channel: '', search: '', sort: 'updated_desc', page_size: '25' };
export function inboxLink(filters: InboxFilters, page?: number) {
  const chosen = Object.entries(inboxDefaults).filter(([key, value]) => filters[key as keyof InboxFilters] !== value).map(([key]) => [key, filters[key as keyof InboxFilters]]);
  const query = new URLSearchParams([...chosen, ...(page ? [['page', String(page)]] : [])]).toString();
  return query ? `/?${query}` : '/';
}
