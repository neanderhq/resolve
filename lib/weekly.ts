const day = 86400000;
export const trendWeeks = 8;
export type Week = { from: Date; to: Date; count: number; mean: number | null };
export type Measured = { at: Date; total: number; count: number };

/**
 * The last eight weeks up to and including today, oldest first. A week is seven whole days in UTC,
 * so everybody reads the same numbers. A week without anything has no mean: nothing is not zero.
 */
export function weekly(now: Date, entries: Iterable<Measured>): Week[] {
  const end = (Math.floor(now.getTime() / day) + 1) * day, start = end - trendWeeks * 7 * day;
  const sums = Array.from({ length: trendWeeks }, () => ({ count: 0, total: 0 }));
  for (const { at, total, count } of entries) {
    const time = at.getTime();
    if (time < start || time >= end) continue;
    const week = sums[Math.floor((time - start) / (7 * day))]; week.count += count; week.total += total;
  }
  return sums.map(({ count, total }, index) => ({ from: new Date(start + index * 7 * day), to: new Date(start + (index * 7 + 6) * day), count, mean: count ? total / count : null }));
}
const format = (date: Date, month: boolean) => date.toLocaleDateString('en-US', { ...(month && { month: 'short' }), day: 'numeric', timeZone: 'UTC' });
/** "Dec 24 – 30", or "Dec 31 – Jan 6" over the end of a month. */
export const weekDates = ({ from, to }: Pick<Week, 'from' | 'to'>) => `${format(from, true)} – ${format(to, from.getUTCMonth() !== to.getUTCMonth())}`;
