'use client';
import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Tooltip } from 'radix-ui';

export type TrendPoint = { value: number | null; text: string };
/** A quiet line without axes. A point without a value is a gap: its neighbours are joined, and it is never drawn as zero. */
export function Trend({ name, points }: { name: string; points: TrendPoint[] }) {
  const [shown, setShown] = useState<number | null>(null), [said, setSaid] = useState('');
  const last = points.length - 1, known = points.flatMap(({ value }, index) => value === null ? [] : [{ value, index }]);
  if (known.length < 2 || known.every(point => point.value === 0)) return null;
  const values = known.map(point => point.value), low = Math.min(...values), span = Math.max(...values) - low;
  // In percent of the area, with room above and below for the line and its dot.
  const x = (index: number) => index / last * 100, y = (value: number) => span ? 90 - (value - low) / span * 80 : 50;
  const line = known.map(point => `${x(point.index)},${y(point.value)}`).join(' L'), first = known[0], newest = known[known.length - 1];
  const marked = shown === null ? newest : known.find(point => point.index === shown);
  const follow = (event: PointerEvent<HTMLDivElement>) => { const box = event.currentTarget.getBoundingClientRect(); setShown(Math.max(0, Math.min(last, Math.round((event.clientX - box.left) / box.width * last)))); };
  function move(event: KeyboardEvent) {
    if (event.key === 'Escape' && shown !== null) { event.stopPropagation(); setShown(null); return; }
    const from = shown ?? last, to = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: last }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(last, to)); setShown(next); setSaid(points[next].text);
  }
  return <Tooltip.Provider><Tooltip.Root open={shown !== null}>
    <Tooltip.Trigger asChild>
      <div role="img" tabIndex={0} data-trend="" aria-label={`${name} over the last ${points.length} weeks. ${points[first.index].text}. ${points[newest.index].text}.`} className="relative size-full rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-card"
        onPointerDown={follow} onPointerMove={follow} onPointerLeave={event => { if (event.pointerType === 'mouse') setShown(null); }}
        onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setShown(now => now ?? last); }} onBlur={() => { setShown(null); setSaid(''); }} onKeyDown={move}>
        <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" className="size-full overflow-visible text-muted-foreground">
          <path d={`M${x(first.index)},100 L${line} L${x(newest.index)},100 Z`} fill="currentColor" fillOpacity={0.07} />
          <path d={`M${line}`} fill="none" stroke="currentColor" strokeOpacity={0.6} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        {marked && <span aria-hidden="true" data-trend-dot="" className="absolute size-[5px] -translate-1/2 rounded-full bg-foreground" style={{ left: `${x(marked.index)}%`, top: `${y(marked.value)}%` }} />}
      </div>
    </Tooltip.Trigger>
    <span role="status" className="sr-only">{said}</span>
    <Tooltip.Portal><Tooltip.Content data-trend-value="" side="bottom" sideOffset={8} collisionPadding={12} className="pointer-events-none z-40 rounded-lg border border-edge bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap text-popover-foreground tabular-nums shadow-lg">{shown !== null && points[shown].text}</Tooltip.Content></Tooltip.Portal>
  </Tooltip.Root></Tooltip.Provider>;
}
