import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contactExposure } from '../scripts/permission-browser.mjs';

const contact = { id: 'abcdef01-2345-4678-9abc-def012345678', email: 'customer@example.invalid' };
test('browser privacy checks retain overlapping emails without treating a permitted contact as forbidden', () => {
  for (const source of ['<small>othercustomer@example.invalid · Harbor</small>', 'self.__next_f.push([1,"othercustomer@example.invalid"])']) {
    assert.deepEqual(contactExposure(source, contact), { uuid: false, email: false });
  }
});
test('browser privacy checks detect forbidden exact emails in records and hidden HTML/RSC values', () => {
  for (const source of [
    '<small>customer@example.invalid · Atlas</small>',
    '<input type="hidden" value="customer@example.invalid">',
    'self.__next_f.push([1,"{\\"email\\":\\"customer@example.invalid\\"}"])',
    '0:{"email":"customer\\u0040example\\u002einvalid"}',
    '<span data-email="customer&#64;example.invalid"></span>',
    '<small>customer<!-- -->@example.invalid</small>',
    '<span>customer&commat;example&period;invalid</span>',
  ]) assert.equal(contactExposure(source, contact).email, true);
});
test('browser privacy checks independently detect forbidden UUIDs even without an email', () => {
  assert.deepEqual(contactExposure(`0:{"id":"${contact.id.toUpperCase()}"}`, contact), { uuid: true, email: false });
});
