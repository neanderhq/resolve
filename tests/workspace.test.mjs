import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bulkSelection, ticketTags, workspaceFilters, workspaceHref } from '../lib/workspace.ts';

test('workspace tags and combined filters are bounded, normalized and round-trip in navigation', () => {
  assert.deepEqual(ticketTags(' Urgent, access, urgent, , ACCESS '), ['access', 'urgent']);
  assert.throws(() => ticketTags('a'.repeat(61)));
  assert.throws(() => ticketTags(Array.from({ length: 21 }, (_, index) => `tag-${index}`).join(',')));
  const longest = Array.from({ length: 20 }, (_, index) => `${String(index).padStart(2, '0')}${'x'.repeat(58)}`).join(', ');
  assert.equal(workspaceFilters(workspaceFilters({ tags: longest })).tags, longest);
  const filters = workspaceFilters({ queue: 'all', category: 'Access', product: 'Portal', tags: 'Fix, Access', status: 'open', priority: 'urgent', channel: 'phone', search: "request & 'text'", sort: 'priority_desc', page_size: '50' });
  const url = new URL(workspaceHref(filters, 2), 'https://resolve.example.invalid');
  assert.deepEqual(workspaceFilters(Object.fromEntries(url.searchParams)), filters);
  assert.equal(url.searchParams.get('page'), '2');
  for (const input of [{ sort: 'updated_at; DROP TABLE tickets' }, { priority: 'critical' }, { page_size: '500' }, { group: 'foreign' }, { assignee: 'other' }, { channel: 'social' }, { category: 'x'.repeat(81) }, { tags: ['x'] }]) assert.throws(() => workspaceFilters(input));
});
test('bulk selection rejects duplicates, malformed versions, oversized and empty selections', () => {
  const first = '12345678-1234-1234-1234-123456789012', second = '22345678-1234-1234-1234-123456789012';
  assert.deepEqual(bulkSelection(JSON.stringify([{ id: second, version: 3 }, { id: first, version: 1 }])), [{ id: first, version: 1 }, { id: second, version: 3 }]);
  for (const input of ['no json', 'null', '{}', '[]', JSON.stringify([{ id: first, version: '1' }]), JSON.stringify([{ id: first, version: 0 }]), JSON.stringify([{ id: first, version: 1 }, { id: first, version: 1 }]), JSON.stringify(Array.from({ length: 101 }, () => ({ id: first, version: 1 })))]) assert.throws(() => bulkSelection(input));
});
