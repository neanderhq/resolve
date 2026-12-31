'use client';
import { useSyncExternalStore } from 'react';

const never = () => () => {};
/** A date in the reader's own time zone. The exact time is on hover, and beside the date where `time` matters. */
export function DateLabel({ date, time = false }: { date: Date | string; time?: boolean }) {
  // The server does not know the reader's zone, so the first paint uses one zone for everybody.
  const here = useSyncExternalStore(never, () => true, () => false), at = new Date(date), timeZone = here ? undefined : 'UTC';
  const day = at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone });
  const exact = `${day}, ${at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone })}`;
  return <time dateTime={at.toISOString()} title={here ? exact : undefined} className="whitespace-nowrap">{time ? exact : day}</time>;
}
