import { AppError, choice, text, uuid } from './security.ts';
import { ticketStatuses } from './lifecycle.ts';

export { priorities } from './ticket-options.ts';
import { priorities } from './ticket-options.ts';
export const channels = ['portal', 'phone', 'walk_up', 'email'] as const;
export const sorts = ['updated_desc', 'created_desc', 'created_asc', 'priority_desc', 'number_desc'] as const;
export const pageSizes = ['25', '50', '100'] as const;
export function ticketTags(value: unknown) {
  const source = text(value ?? '', 'Tags', 2000, 0);
  const tags = [...new Set(source.split(',').map(tag => tag.trim().toLowerCase()).filter(Boolean))];
  if (tags.length > 20 || tags.some(tag => tag.length > 60)) throw new AppError('Use up to 20 tags, each at most 60 characters.');
  return tags.sort();
}
/** One or more choices, written with commas and always in the same order. */
function several(value: unknown, allowed: readonly string[]) {
  if (!value) return '';
  const chosen = String(value).split(',').map(item => choice(item, allowed));
  return allowed.filter(item => chosen.includes(item)).join(',');
}
export function workspaceFilters(input: Record<string, unknown> = {}) {
  return {
    queue: choice(input.queue || 'open', ['open', 'mine', 'unassigned', 'resolved', 'all']),
    group: input.group ? uuid(input.group) : '',
    status: several(input.status, ticketStatuses),
    priority: several(input.priority, priorities),
    assignee: input.assignee === 'none' ? 'none' : input.assignee ? uuid(input.assignee) : '',
    category: text(input.category ?? '', 'Category', 80, 0),
    product: text(input.product ?? '', 'Product', 80, 0),
    tags: ticketTags(input.tags).join(', '),
    channel: input.channel ? choice(input.channel, channels) : '',
    search: text(input.search ?? '', 'Search', 200, 0),
    sort: choice(input.sort || 'updated_desc', sorts),
    page_size: choice(input.page_size || '25', pageSizes),
  };
}
export type WorkspaceFilters = ReturnType<typeof workspaceFilters>;
export function workspaceHref(filters: WorkspaceFilters, page = 1) {
  return '/?' + new URLSearchParams({ ...filters, page: String(page) }).toString();
}
export function bulkSelection(value: unknown) {
  let records: unknown;
  try { records = JSON.parse(text(value, 'Selected tickets', 12000)); } catch { throw new AppError('Choose tickets from the current page.'); }
  if (!Array.isArray(records) || records.length < 1 || records.length > 100) throw new AppError('Choose between 1 and 100 tickets.');
  const selection = records.map(record => {
    if (!record || typeof record !== 'object' || !Number.isSafeInteger(record.version) || record.version < 1) throw new AppError('Invalid ticket version.');
    return { id: uuid(record.id), version: record.version as number };
  });
  if (new Set(selection.map(record => record.id)).size !== selection.length) throw new AppError('Choose each ticket only once.');
  return selection.sort((first, second) => first.id.localeCompare(second.id));
}
