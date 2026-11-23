import assert from 'node:assert/strict';
import { test } from 'node:test';
import { articleFields, articleVersion, satisfactionAnswer } from '../lib/knowledge-rules.ts';
import { GET } from '../app/help/open/route.ts';

test('knowledge validates states, audiences, content bounds and optimistic versions without interpreting HTML', () => {
  const fields = { title: ' Help ', body: '<script>alert(1)</script>', visibility: 'public', status: 'draft' };
  assert.deepEqual(articleFields(fields), { ...fields, title: 'Help' });
  for (const invalid of [{ title: '' }, { title: 'x'.repeat(201) }, { body: '' }, { body: 'x'.repeat(20001) }, { visibility: 'everyone' }, { status: 'deleted' }]) assert.throws(() => articleFields({ ...fields, ...invalid }));
  articleVersion('2', 2);
  for (const version of [undefined, '-1', '1', '2.5', 'wat']) assert.throws(() => articleVersion(version, 2), error => error.status === 409);
});
test('satisfaction permits only one-to-five integer ratings and bounded optional plain-text comments', () => {
  assert.deepEqual(satisfactionAnswer({ rating: '5' }), { rating: 5, comment: '' });
  assert.deepEqual(satisfactionAnswer({ rating: '1', comment: ' <b>Not HTML</b> ' }), { rating: 1, comment: '<b>Not HTML</b>' });
  for (const rating of ['', '0', '6', '1.5', '01', 'true']) assert.throws(() => satisfactionAnswer({ rating }));
  assert.throws(() => satisfactionAnswer({ rating: '3', comment: 'x'.repeat(2001) }));
});
test('anonymous help entry redirects within the browser origin, not the proxy internal host', async () => {
  const response = GET(new Request('http://0.0.0.0:8080/help/open?workspace=synthetic-cedar'));
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/help/synthetic-cedar');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(GET(new Request('http://localhost/help/open?workspace=https://evil.invalid')).status, 400);
});
