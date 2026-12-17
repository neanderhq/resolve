import assert from 'node:assert/strict';
import { test } from 'node:test';
import { businessDeadline, businessMilliseconds, validateCalendar } from '../lib/sla-calendar.ts';
import { calculateSla } from '../lib/sla-clock.ts';

const instant = value => Date.parse(value);
const allHours = Array.from({ length: 7 }, () => [[0, 1440]]);
const weekdays = [[], [[540, 1020]], [[540, 1020]], [[540, 1020]], [[540, 1020]], [[540, 1020]], []];
const policy = { id: 'synthetic-policy', name: 'Synthetic targets', timezone: 'UTC', weekly: allHours, holidays: [], response_minutes: 60, resolution_minutes: 120 };
const event = (time, status = 'open', overrides = {}) => ({ occurred_at: new Date(time), snapshot: { status, merged: false, policy }, human_response: false, ...overrides });

test('SLA calendar rejects invalid zones, dates, empty/overlapping windows and malformed minutes', () => {
  validateCalendar(policy);
  for (const changed of [{ timezone: 'not/a-zone' }, { holidays: ['2026-02-30'] }, { weekly: [] }, { weekly: allHours.map(() => []) }, { weekly: allHours.map(() => [[20, 10]]) }, { weekly: allHours.map(() => [[0, 60], [30, 90]]) }, { weekly: allHours.map(() => [[0.5, 60]]) }]) assert.throws(() => validateCalendar({ ...policy, ...changed }), error => error.status === 400);
});
test('business minutes skip weekends, split breaks and local holidays', () => {
  const calendar = { ...policy, weekly: weekdays, holidays: ['2026-11-23'] };
  const start = instant('2026-11-20T16:30Z'), end = instant('2026-11-24T09:30Z');
  assert.equal(businessMilliseconds(calendar, start, end), 60 * 60000);
  assert.equal(businessDeadline(calendar, start, 60 * 60000), '2026-11-24T09:30:00.000Z');
  const split = { ...policy, weekly: allHours.map(() => [[540, 720], [780, 1020]]) };
  assert.equal(businessMilliseconds(split, instant('2026-11-23T11:30Z'), instant('2026-11-23T13:30Z')), 60 * 60000);
});
test('holiday dates and business hours use the policy zone, including fractional offsets', () => {
  const calendar = { ...policy, timezone: 'Asia/Kathmandu', holidays: ['2026-11-24'] };
  assert.equal(businessMilliseconds(calendar, instant('2026-11-23T18:00Z'), instant('2026-11-23T19:00Z')), 15 * 60000);
});
test('spring DST skips nonexistent minutes and fall DST counts both repeated hours', () => {
  const calendar = { ...policy, timezone: 'America/New_York', weekly: allHours.map(() => [[60, 240]]) };
  assert.equal(businessMilliseconds(calendar, instant('2026-03-08T05:00Z'), instant('2026-03-08T10:00Z')), 120 * 60000);
  assert.equal(businessDeadline(calendar, instant('2026-03-08T06:00Z'), 120 * 60000), '2026-03-08T08:00:00.000Z');
  assert.equal(businessMilliseconds(calendar, instant('2026-11-01T04:00Z'), instant('2026-11-01T10:00Z')), 240 * 60000);
});
test('calendar windows account for half-hour DST and a skipped local date', () => {
  const lordHowe = { ...policy, timezone: 'Australia/Lord_Howe', weekly: allHours.map(() => [[90, 120]]) };
  assert.equal(businessMilliseconds(lordHowe, instant('2026-04-04T12:00Z'), instant('2026-04-05T00:00Z')), 60 * 60000);
  assert.equal(businessDeadline(lordHowe, instant('2026-04-04T12:00Z'), 45 * 60000), '2026-04-04T15:15:00.000Z');
  const apia = { ...policy, timezone: 'Pacific/Apia' };
  assert.equal(businessMilliseconds(apia, instant('2011-12-29T10:00Z'), instant('2011-12-31T10:00Z')), 48 * 3600000);
  const friday = { ...apia, weekly: [[], [], [], [], [], [[0, 60]], []] };
  assert.equal(businessDeadline(friday, instant('2011-12-29T10:00Z'), 30 * 60000), '2012-01-05T10:30:00.000Z');
});
test('clock preserves partial minutes and treats a response exactly on deadline as on time', () => {
  const state = calculateSla([event('2026-11-23T09:00:30Z'), event('2026-11-23T10:00:30Z', 'open', { human_response: true })], instant('2026-11-23T10:01Z'));
  assert.equal(state.responseElapsed, 3600000); assert.equal(state.breaches.length, 0);
  assert.equal(state.resolutionElapsed, 3630000);
});
test('pending pauses both clocks, human reply stops only response, reopening resumes resolution', () => {
  const state = calculateSla([
    event('2026-11-23T09:00Z'), event('2026-11-23T09:30Z', 'pending_customer'),
    event('2026-11-23T14:00Z'), event('2026-11-23T14:10Z', 'open', { human_response: true }),
    event('2026-11-23T14:30Z', 'resolved'), event('2026-11-24T09:00Z')
  ], instant('2026-11-24T09:15Z'));
  assert.equal(state.responseElapsed, 40 * 60000); assert.equal(state.resolutionElapsed, 75 * 60000);
  assert.equal(state.responseAt, '2026-11-23T14:10:00.000Z'); assert.equal(state.breaches.length, 0);
});
test('priority/policy/reassignment/reopening never erase elapsed time or a recorded breach', () => {
  const relaxed = { ...policy, id: 'relaxed', response_minutes: 240, resolution_minutes: 480 };
  const events = [event('2026-11-23T09:00Z'), event('2026-11-23T10:01Z'), event('2026-11-23T10:02Z', 'resolved'), event('2026-11-24T09:00Z', 'open', { snapshot: { status: 'open', merged: false, policy: relaxed } })];
  const state = calculateSla(events, instant('2026-11-24T09:30Z'));
  assert.equal(state.responseElapsed, 92 * 60000); assert.equal(state.resolutionElapsed, 92 * 60000);
  assert.deepEqual(state.breaches, [{ metric: 'response', breached_at: '2026-11-23T10:00:00.000Z', policy_id: policy.id }]);
});
test('a stricter target records a breach at policy change, not retroactively', () => {
  const strict = { ...policy, response_minutes: 10 };
  const state = calculateSla([event('2026-11-23T09:00Z'), event('2026-11-23T09:30Z', 'open', { snapshot: { status: 'open', merged: false, policy: strict } })], instant('2026-11-23T09:31Z'));
  assert.equal(state.breaches[0].breached_at, '2026-11-23T09:30:00.000Z');
});
test('unmatched policy keeps existing clock; no policy does not invent elapsed time', () => {
  const empty = { status: 'open', merged: false, policy: null };
  const none = calculateSla([event('2026-11-23T09:00Z', 'open', { snapshot: empty })], instant('2026-11-23T12:00Z'));
  assert.equal(none.policy, null); assert.equal(none.resolutionElapsed, 0);
  const state = calculateSla([event('2026-11-23T09:00Z'), event('2026-11-23T09:30Z', 'open', { snapshot: empty })], instant('2026-11-23T09:45Z'));
  assert.equal(state.resolutionElapsed, 45 * 60000);
});
test('merged tickets stop accruing and replay is deterministic', () => {
  const events = [event('2026-11-23T09:00Z'), event('2026-11-23T09:10Z', 'open', { snapshot: { status: 'open', merged: true, policy } })];
  const first = calculateSla(events, instant('2026-11-24T09:00Z'));
  assert.equal(first.resolutionElapsed, 10 * 60000); assert.equal(first.resolutionDue, null);
  assert.deepEqual(first, calculateSla(events, instant('2026-11-24T09:00Z')));
});
test('legacy first human replies are retained without fabricating pre-policy elapsed time', () => {
  const state = calculateSla([event('2026-11-23T09:00Z', 'open', { snapshot: { status: 'open', merged: false, policy: null, prior_response_at: '2026-11-20T10:00:00Z' } }), event('2026-11-23T10:00Z')], instant('2026-11-23T10:30Z'));
  assert.equal(state.responseAt, '2026-11-20T10:00:00.000Z'); assert.equal(state.responseElapsed, 0);
  assert.equal(state.resolutionElapsed, 30 * 60000);
});
