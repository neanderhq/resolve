import { excerpt, searchWords, wordQuery } from '../lib/search.ts';
import { fileProblem, plainName } from '../lib/file-rules.ts';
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

test('a search becomes words, a safe query and a short line around the first find', () => {
  assert.deepEqual(searchWords(" INV-2044, inv 'Größe'; "), ['inv', '2044', 'größe']);
  assert.equal(wordQuery(['inv', '2044']), "'inv':* | '2044':*");
  const long = `${'before '.repeat(30)}the red valve leaks ${'after '.repeat(60)}`, found = excerpt('m', long, ['valv']);
  assert.equal(found.hit, 'valve'); assert.ok(found.before.startsWith('…') && found.before.length < 60 && found.after.endsWith('…') && found.after.length < 150);
  assert.equal(excerpt('m', 'nothing here', ['valve']), null);
});
test('file names from any computer become plain ones, and problems are said early', () => {
  for (const [name, plain] of [['Bildschirmfoto 2026-12-30 um 10.15.02.png', 'Bildschirmfoto 2026-12-30 um 10.15.02.png'], ['Screenshot 2026-12-30 at 9.15.02\u202fAM.PNG', 'Screenshot 2026-12-30 at 9.15.02 AM.png'], ['Größe für Müller (1).pdf', 'Grosse fur Muller 1.pdf'], ['..\\..\\x.txt', 'x.txt'], ['请.jpg', 'File.jpg'], [`${'a'.repeat(200)}.jpeg`, `${'a'.repeat(70)}.jpeg`]]) {
    assert.equal(plainName(name), plain); assert.match(plain, /^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,75}\.(txt|pdf|jpe?g|png)$/);
  }
  assert.match(fileProblem('a.docx', 5), /not a TXT/); assert.match(fileProblem('a.png', 10485761), /larger than 10 MB/); assert.match(fileProblem('a.png', 0), /empty/); assert.equal(fileProblem('a.PNG', 10485760), '');
});
