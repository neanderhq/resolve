'use client';
import { useEffect, useState } from 'react';

export function TicketPresence({ ticketId, actorId }: { ticketId: string; actorId: string }) {
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    let stopped = false;
    const controller = new AbortController();
    async function refresh() {
      if (document.visibilityState !== 'visible') { setPeople([]); return; }
      try {
        const heartbeat = await fetch(`/api/tickets/${ticketId}/collaboration`, { method: 'POST', body: new URLSearchParams({ actor_id: actorId }), signal: controller.signal });
        if (!heartbeat.ok) throw new Error();
        const response = await fetch(`/api/tickets/${ticketId}/collaboration`, { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!stopped) { setPeople(data.presence); }
      } catch { if (!stopped) { setPeople([]); } }
    }
    void refresh();
    const interval = window.setInterval(() => void refresh(), 20000);
    document.addEventListener('visibilitychange', refresh);
    return () => { stopped = true; controller.abort(); window.clearInterval(interval); document.removeEventListener('visibilitychange', refresh); };
  }, [ticketId, actorId]);
  // Nothing until somebody else is known to be here.
  return <div role="status" className="empty:hidden">{people.length > 0 && <p data-content-enter="" className="flex items-center gap-2 px-6 py-3 text-xs text-muted-foreground"><span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[#16a34a]" />
    <span>{`Also viewing: ${people.map(person => person.name).join(', ')}.`}</span></p>}</div>;
}
