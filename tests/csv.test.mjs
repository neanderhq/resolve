import assert from 'node:assert/strict';
import { test } from 'node:test';
import { csvDocument, parseImport } from '../lib/csv.ts';

test('CSV import handles strict headers, BOM, CRLF, escaped quotes and quoted multiline fields', () => {
  const parsed = parseImport('contacts', '\uFEFFname,email,organization\r\n"Alex, ""A""",alex@example.invalid,"Line one\nLine two"\r\n');
  assert.equal(parsed.length, 1); assert.equal(parsed[0].row, 2);
  assert.deepEqual(parsed[0].values, { name: 'Alex, "A"', email: 'alex@example.invalid', organization: 'Line one\nLine two' });
  for (const source of ['Name,email,organization\na,b,c', 'name,email,organization,tenant_id\na,b,c,d', 'name,email,organization\n"unfinished', 'name,email,organization\n"a"oops,b,c', 'name,email,organization\na,b', 'name,email,organization\na,b,c\n\n']) assert.throws(() => parseImport('contacts', source), /CSV row/);
  assert.throws(() => parseImport('staff', 'name,email,role\n'), /1 and 500/);
  assert.throws(() => parseImport('organizations', 'name\n' + 'a\n'.repeat(501)), /1 and 500/);
  assert.throws(() => parseImport('organizations', 'name\n\0'), /NUL/);
});
test('CSV export quotes every cell and neutralizes spreadsheet formulas and control-prefix payloads', () => {
  const source = csvDocument(['Resolve'], [['=1+1'], [' +SUM(A1)'], ['\t@SUM(A1)'], ['-2'], ['"quoted",value\nnext'], ['ordinary'], [null]]);
  for (const fragment of ['"\'=1+1"', '"\' +SUM(A1)"', '"\'\t@SUM(A1)"', '"\'-2"', '"""quoted"",value\nnext"', '"ordinary"', '""']) assert.ok(source.includes(fragment));
  assert.ok(source.startsWith('\uFEFF"Resolve"\r\n'));
});
