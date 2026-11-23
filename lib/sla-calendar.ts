import { AppError } from './security.ts';

export type Calendar = { timezone: string; weekly: [number, number][][]; holidays: string[] };
const dayMilliseconds = 86400000;
const intervalCache = new Map<string, [number, number][]>();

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

function intervals(calendar: Calendar, day: number) {
  const key = JSON.stringify([calendar.timezone, calendar.weekly, calendar.holidays, day]);
  const cached = intervalCache.get(key);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: calendar.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const result: [number, number][] = [];
  for (let minute = 0; minute < 1440; minute++) {
    const instant = day + minute * 60000;
    const parts = Object.fromEntries(formatter.formatToParts(instant).map(part => [part.type, part.value]));
    const date = `${parts.year}-${parts.month}-${parts.day}`;
    const weekday = new Date(date + 'T00:00:00Z').getUTCDay();
    const localMinute = Number(parts.hour) * 60 + Number(parts.minute);
    if (!calendar.holidays.includes(date) && calendar.weekly[weekday].some(([start, end]) => localMinute >= start && localMinute < end)) {
      const last = result.at(-1);
      if (last?.[1] === instant) last[1] += 60000;
      else result.push([instant, instant + 60000]);
    }
  }
  if (intervalCache.size >= 512) intervalCache.delete(intervalCache.keys().next().value!);
  intervalCache.set(key, result);
  return result;
}

export function businessMilliseconds(calendar: Calendar, start: number, end: number) {
  let elapsed = 0;
  for (let day = Math.floor(start / dayMilliseconds) * dayMilliseconds; day < end; day += dayMilliseconds) {
    for (const [opening, closing] of intervals(calendar, day)) elapsed += Math.max(0, Math.min(end, closing) - Math.max(start, opening));
  }
  return elapsed;
}

export function businessDeadline(calendar: Calendar, start: number, remaining: number): string | null {
  if (remaining <= 0) return new Date(start).toISOString();
  const firstDay = Math.floor(start / dayMilliseconds) * dayMilliseconds;
  for (let offset = 0; offset < 3660; offset++) {
    for (const [opening, closing] of intervals(calendar, firstDay + offset * dayMilliseconds)) {
      const available = Math.max(0, closing - Math.max(start, opening));
      if (available > 0 && available >= remaining) return new Date(Math.max(start, opening) + remaining).toISOString();
      remaining -= available;
    }
  }
  return null;
}
