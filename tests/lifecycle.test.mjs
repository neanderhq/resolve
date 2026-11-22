import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canReopen, expectedVersion, lifecycleRules, ticketStatuses } from '../lib/lifecycle.ts';

test('lifecycle versions reject missing, malformed and stale writes', () => {
  expectedVersion('2', 2);
  for (const value of [undefined, '', '-1', '1.5', '3']) assert.throws(() => expectedVersion(value, 2), error => error.status === 409);
});
test('lifecycle windows include the boundary and configuration fails closed', () => {
  const saved = process.env.TICKET_REOPEN_HOURS;
  try {
    process.env.TICKET_REOPEN_HOURS = '2';
    const ticket = { status: 'resolved', resolved_at: new Date(0), closed_at: null };
    assert.equal(canReopen(ticket, 7200000), true);
    assert.equal(canReopen(ticket, 7200001), false);
    process.env.TICKET_REOPEN_HOURS = '-1';
    assert.throws(lifecycleRules, error => error.status === 503);
    assert.deepEqual(ticketStatuses, ['new', 'open', 'pending_customer', 'resolved', 'closed']);
  } finally { if (saved === undefined) delete process.env.TICKET_REOPEN_HOURS; else process.env.TICKET_REOPEN_HOURS = saved; }
});
