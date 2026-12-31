import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekDates, weekly } from '../lib/weekly.ts';

const now = new Date('2026-12-30T16:20:00Z'), one = (at, total = 0) => ({ at: new Date(at), count: 1, total });
const counts = weeks => weeks.map(week => week.count);

test('eight weeks of whole days end today', () => {
  const weeks = weekly(now, []);
  assert.deepEqual(weeks.map(weekDates), ['Nov 5 – 11', 'Nov 12 – 18', 'Nov 19 – 25', 'Nov 26 – Dec 2', 'Dec 3 – 9', 'Dec 10 – 16', 'Dec 17 – 23', 'Dec 24 – 30']);
  assert.ok(weeks.every(week => week.count === 0 && week.mean === null));
});
test('a week starts at midnight UTC and nothing outside the eight weeks counts', () => {
  assert.deepEqual(counts(weekly(now, [one('2026-12-23T23:59:59.999Z'), one('2026-12-24T00:00:00Z'), one('2026-12-30T23:59:59.999Z')])), [0, 0, 0, 0, 0, 0, 1, 2]);
  assert.deepEqual(counts(weekly(now, [one('2026-11-04T23:59:59.999Z'), one('2026-11-05T00:00:00Z'), one('2026-12-31T00:00:00Z')])), [1, 0, 0, 0, 0, 0, 0, 0]);
});
test('the time zone of the server and a change of clocks do not move a week', () => {
  const before = process.env.TZ;
  try {
    for (const zone of ['UTC', 'Asia/Dubai', 'America/Los_Angeles', 'Pacific/Kiritimati']) {
      process.env.TZ = zone;
      const weeks = weekly(new Date('2026-11-04T00:00:00Z'), [one('2026-10-28T23:59:59Z'), one('2026-10-29T00:00:00Z')]);
      assert.deepEqual(counts(weeks).slice(-2), [1, 1]); assert.equal(weekDates(weeks[7]), 'Oct 29 – Nov 4');
    }
  } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
});
test('an average weighs every entry, and an empty week has none', () => {
  const weeks = weekly(now, [one('2026-12-29T10:00:00Z', 10), { at: new Date('2026-12-28T00:00:00Z'), count: 3, total: 50 }, one('2026-12-20T00:00:00Z', 0)]);
  assert.equal(weeks[7].mean, 15); assert.equal(weeks[6].mean, 0); assert.equal(weeks[5].mean, null);
});
