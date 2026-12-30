import { AppError } from './security.ts';

export type Calendar = { timezone: string; weekly: [number, number][][]; holidays: string[] };
const minuteMilliseconds = 60000;
const dayMilliseconds = 1440 * minuteMilliseconds;
const blockMilliseconds = 2 * dayMilliseconds;
const forecastDays = 3660;
type OffsetSpan = [start: number, end: number, offset: number];
const offsetCache = new Map<string, OffsetSpan[]>();
const formatters = new Map<string, Intl.DateTimeFormat>();

function offsetFormatter(timezone: string) {
  const cached = formatters.get(timezone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat('en', { timeZone: timezone, hour: 'numeric', timeZoneName: 'longOffset' });
  if (formatters.size >= 64) formatters.delete(formatters.keys().next().value!);
  formatters.set(timezone, formatter);
  return formatter;
}

export function validateCalendar(value: Calendar) {
  try { new Intl.DateTimeFormat('en', { timeZone: value.timezone }).format(); }
  catch { throw new AppError('Enter a valid time zone, for example Europe/Paris.'); }
  if (!Array.isArray(value.weekly) || value.weekly.length !== 7) throw new AppError('Business hours need seven days, Sunday first.');
  let windows = 0;
  for (const day of value.weekly) {
    if (!Array.isArray(day) || day.length > 8) throw new AppError('Use up to eight non-overlapping windows per day.');
    let previous = 0;
    for (const window of day) {
      if (!Array.isArray(window) || window.length !== 2 || !window.every(Number.isInteger) || window[0] < previous || window[1] > 1440 || window[0] >= window[1]) throw new AppError('Hours must be ordered, non-overlapping minute ranges between 0 and 1440.');
      previous = window[1]; windows++;
    }
  }
  if (!windows) throw new AppError('Choose at least one weekly business-hours window.');
  if (!Array.isArray(value.holidays) || value.holidays.length > 366 || value.holidays.some(day => typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day)) throw new AppError('Use up to 366 valid holiday dates (YYYY-MM-DD).');
  return value;
}

function offsetAt(formatter: Intl.DateTimeFormat, instant: number) {
  const zone = formatter.formatToParts(instant).find(part => part.type === 'timeZoneName')!.value;
  if (zone === 'GMT') return 0;
  const [, sign, hours, minutes, seconds = '0'] = /^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(zone)!;
  const offsetMinutes = Number(hours) * 60 + Number(minutes) + Number(seconds) / 60;
  // Calendar windows have always been evaluated at the start of each UTC minute.
  return Math.floor(sign === '-' ? -offsetMinutes : offsetMinutes) * minuteMilliseconds;
}

function offsetSpans(timezone: string, formatter: Intl.DateTimeFormat, block: number) {
  const key = `${timezone}:${block}`;
  const cached = offsetCache.get(key);
  if (cached) {
    offsetCache.delete(key);
    offsetCache.set(key, cached);
    return cached;
  }

  const end = block + blockMilliseconds;
  const firstOffset = offsetAt(formatter, block);
  const lastOffset = offsetAt(formatter, end - minuteMilliseconds);
  const spans: OffsetSpan[] = [];
  if (firstOffset === lastOffset) {
    spans.push([block, end, firstOffset]);
  } else {
    // IANA offset changes are more than two days apart. Find the first UTC
    // minute at the new offset, preserving both sides of gaps and repeats.
    let low = 0, high = blockMilliseconds / minuteMilliseconds - 1;
    while (high - low > 1) {
      const middle = Math.floor((low + high) / 2);
      if (offsetAt(formatter, block + middle * minuteMilliseconds) === firstOffset) low = middle;
      else high = middle;
    }
    const transition = block + high * minuteMilliseconds;
    spans.push([block, transition, firstOffset], [transition, end, lastOffset]);
  }
  // Keep a full forecast reusable for both metrics even when the cache is full.
  if (offsetCache.size >= 4096) offsetCache.delete(offsetCache.keys().next().value!);
  offsetCache.set(key, spans);
  return spans;
}

function* businessIntervals(calendar: Calendar, start: number, end: number): Generator<[number, number] | null> {
  if (start >= end) return;
  yield null;
  const formatter = offsetFormatter(calendar.timezone);
  const holidays = new Set(calendar.holidays.map(holiday => Date.parse(holiday)));
  for (let block = Math.floor(start / blockMilliseconds) * blockMilliseconds; block < end; block += blockMilliseconds) {
    yield null;
    for (const [spanStart, spanEnd, offset] of offsetSpans(calendar.timezone, formatter, block)) {
      const from = Math.max(start, spanStart) + offset;
      const to = Math.min(end, spanEnd) + offset;
      if (from >= to) continue;
      for (let day = Math.floor(from / dayMilliseconds) * dayMilliseconds; day < to; day += dayMilliseconds) {
        if (holidays.has(day)) continue;
        for (const [opening, closing] of calendar.weekly[new Date(day).getUTCDay()]) {
          const open = Math.max(from, day + opening * minuteMilliseconds);
          const close = Math.min(to, day + closing * minuteMilliseconds);
          if (open < close) yield [open - offset, close - offset];
        }
      }
    }
  }
}

export function* countBusinessMilliseconds(calendar: Calendar, start: number, end: number): Generator<void, number> {
  let elapsed = 0;
  for (const interval of businessIntervals(calendar, start, end)) {
    if (interval) elapsed += interval[1] - interval[0];
    else yield;
  }
  return elapsed;
}

export function* findBusinessDeadline(calendar: Calendar, start: number, remaining: number): Generator<void, string | null> {
  if (remaining <= 0) return new Date(start).toISOString();
  const firstDay = Math.floor(start / dayMilliseconds) * dayMilliseconds;
  for (const interval of businessIntervals(calendar, start, firstDay + forecastDays * dayMilliseconds)) {
    if (interval) {
      const available = interval[1] - interval[0];
      if (available >= remaining) return new Date(interval[0] + remaining).toISOString();
      remaining -= available;
    } else {
      yield;
    }
  }
  return null;
}

export function finishCalendarWork<T>(work: Generator<void, T>): T {
  for (let step = work.next(); ; step = work.next()) {
    if (step.done) return step.value;
  }
}

export function businessMilliseconds(calendar: Calendar, start: number, end: number) {
  return finishCalendarWork(countBusinessMilliseconds(calendar, start, end));
}

export function businessDeadline(calendar: Calendar, start: number, remaining: number) {
  return finishCalendarWork(findBusinessDeadline(calendar, start, remaining));
}
