import { AppError } from './security.ts';

export type Calendar = { timezone: string; weekly: [number, number][][]; holidays: string[] };
const dayMilliseconds = 86400000;
const minuteMilliseconds = 60000;
const deadlineDays = 3660;

export function validateCalendar(value: Calendar) {
  try { new Intl.DateTimeFormat('en', { timeZone: value.timezone }).format(); }
  catch { throw new AppError('Choose a valid IANA time zone.'); }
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

function intervals(calendar: Calendar, day: number, offsetAt: (instant: number) => number) {
  const result: [number, number][] = [];
  const weekday = new Date(day).getUTCDay();
  // A UTC day can touch only these three local dates.
  if (![weekday, (weekday + 6) % 7, (weekday + 1) % 7].some(index => calendar.weekly[index].length)) return result;

  const addWindows = (start: number, end: number, offset: number) => {
    const localEnd = end + offset;
    for (let date = Math.floor((start + offset) / dayMilliseconds) * dayMilliseconds; date < localEnd; date += dayMilliseconds) {
      const localDate = new Date(date);
      const windows = calendar.weekly[localDate.getUTCDay()];
      if (!windows.length || calendar.holidays.includes(localDate.toISOString().slice(0, 10))) continue;
      for (const [opening, closing] of windows) {
        const from = Math.max(start, date + opening * minuteMilliseconds - offset);
        const to = Math.min(end, date + closing * minuteMilliseconds - offset);
        if (from < to) result.push([from, to]);
      }
    }
  };
  const end = day + dayMilliseconds;
  const firstOffset = offsetAt(day), lastOffset = offsetAt(end - minuteMilliseconds);
  if (firstOffset === lastOffset) {
    addWindows(day, end, firstOffset);
  } else {
    // IANA offset changes are separated by more than a UTC day. Find the
    // first UTC minute with the new offset, preserving minute sampling.
    let lo = 0, hi = 1439;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (offsetAt(day + mid * minuteMilliseconds) === firstOffset) lo = mid;
      else hi = mid;
    }
    const transition = day + hi * minuteMilliseconds;
    addWindows(day, transition, firstOffset);
    addWindows(transition, end, lastOffset);
  }
  return result;
}

function* calendarDays(calendar: Calendar, start: number, end: number) {
  let formatter: Intl.DateTimeFormat | undefined;
  const offsetAt = (instant: number) => {
    formatter ??= new Intl.DateTimeFormat('en-US', { timeZone: calendar.timezone, timeZoneName: 'longOffset' });
    const offset = formatter.formatToParts(instant).find(part => part.type === 'timeZoneName')!.value;
    if (offset === 'GMT') return 0;
    const [hours, minutes, seconds = 0] = offset.slice(4).split(':').map(Number);
    const signedMinutes = (offset[3] === '-' ? -1 : 1) * (hours * 60 + minutes + seconds / 60);
    return Math.floor(signedMinutes) * minuteMilliseconds;
  };
  for (let day = Math.floor(start / dayMilliseconds) * dayMilliseconds; day < end; day += dayMilliseconds) {
    yield intervals(calendar, day, offsetAt);
  }
}

export function* businessMillisecondsWork(calendar: Calendar, start: number, end: number): Generator<void, number> {
  let elapsed = 0;
  if (start >= end) return elapsed;
  for (const day of calendarDays(calendar, start, end)) {
    for (const [opening, closing] of day) elapsed += Math.max(0, Math.min(end, closing) - Math.max(start, opening));
    yield;
  }
  return elapsed;
}

export function* businessDeadlineWork(calendar: Calendar, start: number, remaining: number): Generator<void, string | null> {
  if (remaining <= 0) return new Date(start).toISOString();
  const firstDay = Math.floor(start / dayMilliseconds) * dayMilliseconds;
  for (const day of calendarDays(calendar, start, firstDay + deadlineDays * dayMilliseconds)) {
    for (const [opening, closing] of day) {
      const available = Math.max(0, closing - Math.max(start, opening));
      if (available > 0 && available >= remaining) return new Date(Math.max(start, opening) + remaining).toISOString();
      remaining -= available;
    }
    yield;
  }
  return null;
}

export function finishCalendarWork<Result>(work: Generator<void, Result>) {
  let step = work.next();
  while (!step.done) step = work.next();
  return step.value;
}

export function businessMilliseconds(calendar: Calendar, start: number, end: number) {
  return finishCalendarWork(businessMillisecondsWork(calendar, start, end));
}

export function businessDeadline(calendar: Calendar, start: number, remaining: number) {
  return finishCalendarWork(businessDeadlineWork(calendar, start, remaining));
}
