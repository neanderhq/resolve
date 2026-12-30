'use client';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect;
/** The column beside a long page. It stays in view while the page scrolls, and scrolls inside when it is taller than the window.
 *  Where the columns stack it is a normal section. The sizes live in app.css. */
export function SidePanel({ label, children }: { label: string; children: ReactNode }) {
  const frame = useRef<HTMLElement>(null), scroller = useRef<HTMLDivElement>(null), [more, setMore] = useState({ above: false, below: false, scrolls: false });
  useBeforePaint(() => {
    const outside = frame.current!, box = scroller.current!;
    // It ends above the bottom of the window also before the page has scrolled, so its height follows its place.
    // Measured without the short motion of a page that just came in.
    const place = () => {
      let top = -window.scrollY;
      for (let part: Element | null = outside.parentElement; part instanceof HTMLElement; part = part.offsetParent) top += part.offsetTop;
      outside.style.setProperty('--panel-place', `${Math.round(top)}px`);
    };
    const look = () => {
      const room = getComputedStyle(box).overflowY === 'auto' ? box.scrollHeight - box.clientHeight : 0;
      const next = { above: room > 1 && box.scrollTop > 1, below: room > 1 && box.scrollTop < room - 1, scrolls: room > 1 };
      setMore(old => old.above === next.above && old.below === next.below && old.scrolls === next.scrolls ? old : next);
    };
    const update = () => { place(); look(); };
    /** Only the panel moves, never the page. What does not fit starts at its top. */
    const show = (part: Element) => {
      if (getComputedStyle(box).overflowY !== 'auto') return;
      const at = part.getBoundingClientRect(), view = box.getBoundingClientRect(), edge = 12;
      const down = at.bottom + edge - view.bottom, up = at.top - view.top;
      const by = down > 0 ? Math.min(down, up) : up < 0 ? up - edge : 0;
      if (by) box.scrollBy({ top: by, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    };
    let opening = 0;
    // The section opens with a short motion first; then its full height is known.
    const opened = (event: Event) => { const part = event.target as HTMLDetailsElement; if (part.open && part.contains(document.activeElement)) { window.clearTimeout(opening); opening = window.setTimeout(() => show(part), 220); } };
    const changes = new MutationObserver(list => {
      for (const change of list) for (const node of change.addedNodes) if (node instanceof Element) { const alert = node.closest('[role=alert]') ?? node.querySelector('[role=alert]'); if (alert) return show(alert); }
    });
    const sizes = new ResizeObserver(update);
    update();
    sizes.observe(box); sizes.observe(box.firstElementChild!); sizes.observe(outside.parentElement!);
    // A title that takes another line, or a notice above, moves the panel down.
    for (const part of outside.parentElement!.parentElement!.children) sizes.observe(part);
    changes.observe(box, { childList: true, subtree: true });
    box.addEventListener('scroll', look, { passive: true }); box.addEventListener('toggle', opened, true);
    window.addEventListener('scroll', update, { passive: true }); window.addEventListener('resize', update);
    return () => {
      window.clearTimeout(opening); sizes.disconnect(); changes.disconnect();
      box.removeEventListener('scroll', look); box.removeEventListener('toggle', opened, true);
      window.removeEventListener('scroll', update); window.removeEventListener('resize', update);
    };
  }, []);
  return <aside ref={frame} data-panel="" data-side-panel="" data-above={more.above} data-below={more.below} aria-label={label} className="min-w-0">
    <div ref={scroller} data-side-scroll="" data-scrolls={more.scrolls} {...(more.scrolls ? { tabIndex: 0, role: 'group', 'aria-label': `${label}, scrollable` } : {})}><div className="divide-y divide-edge">{children}</div></div>
  </aside>;
}
