'use client';
import { useEffect, useRef, useState } from 'react';
import { openWindow } from '@/components/ui/dialog';
import { Select } from '@/components/ui/select';
import { OvertakenNotice } from './forms';
import { useSettle } from './settle.ts';
import { words } from './status';
import { say } from './toast';

const active = ['new', 'open', 'pending_customer'];
/** Saved as soon as it is chosen, with a way back. Resolving asks for its details first. */
export function TicketState({ ticketId, actorId, version, status }: { ticketId: string; actorId: string; version: number; status: string }) {
  const [shown, setShown] = useState(status), [seen, setSeen] = useState(version), [error, setError] = useState(''), [after, setAfter] = useState<string>(), [busy, setBusy] = useState(false), [, settle] = useSettle();
  if (seen !== version) { setSeen(version); setShown(status); setError(''); }
  const latest = useRef({ version, status });
  useEffect(() => { latest.current = { version, status }; }, [version, status]);
  const ended = !active.includes(status);
  async function save(next: string, back = false) {
    const before = latest.current.status;
    setShown(next); setError(''); setBusy(true);
    let problem = '', then: string | undefined;
    try {
      const reply = await fetch('/api/actions/status', { method: 'POST', body: new URLSearchParams({ ticket_id: ticketId, actor_id: actorId, version: String(latest.current.version), status: next }) });
      if (!reply.ok) { const answer = await reply.json(); problem = answer.error || 'Something went wrong. Please try again.'; then = answer.next; }
    } catch { problem = 'Could not reach Neander Customer Help Desk. Check your connection and try again.'; }
    if (problem) {
      setBusy(false); setShown(before); setError(problem); setAfter(then);
      if (back) say(problem, { problem: true });
      return;
    }
    settle(window.location.pathname + window.location.search, () => {
      setBusy(false);
      // Opening a finished ticket again, or closing one, has its own way back on the page.
      say(`Status changed to ${words(next)}`, back || !active.includes(before) || !active.includes(next) ? undefined : { undo: () => void save(before, true) });
    });
  }
  function show() { setBusy(true); settle(after === 'gone' ? '/' : window.location.pathname + window.location.search, () => { setBusy(false); setError(''); }); }
  const options = [...new Set([...(ended ? [status, 'open', 'closed'] : [...active, 'resolved'])])];
  return <div className="grid gap-2" data-saving="" aria-busy={busy}>
    <Select aria-label="Status" value={shown} options={options.map(value => ({ value, label: words(value) }))}
      onValueChange={next => { if (busy || next === shown) return; if (next === 'resolved') openWindow('resolve'); else void save(next); }} />
    {error && <OvertakenNotice text={error} next={after} onShow={show} />}
  </div>;
}
