'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Confirm } from '@/components/ui/dialog';
import { forgetPages } from './held.ts';
import { useSettle } from './settle.ts';
import { say } from './toast';

async function send(operation: string, fields: Record<string, string>) {
  try {
    const reply = await fetch(`/api/actions/${operation}`, { method: 'POST', body: new URLSearchParams(fields) });
    return reply.ok ? '' : (await reply.json()).error || 'Something went wrong. Please try again.';
  } catch { return 'Could not reach Neander Customer Help Desk. Check your connection and try again.'; }
}
/** Asks once, takes the ticket out of the lists, and offers the way back. */
export function SpamButton({ ticketId, version, sender }: { ticketId: string; version: number; sender: string }) {
  const [asking, setAsking] = useState(false), [busy, setBusy] = useState(false), [, settle] = useSettle(), router = useRouter();
  async function undo() {
    const problem = await send('not-spam', { kind: 'ticket', id: ticketId });
    if (problem) return say(problem, { problem: true });
    forgetPages(); router.push(`/tickets/${ticketId}`); router.refresh(); say('Ticket is back');
  }
  async function mark() {
    setAsking(false); setBusy(true);
    const problem = await send('mark-spam', { ticket_id: ticketId, version: String(version) });
    if (problem) { setBusy(false); return say(problem, { problem: true }); }
    settle('/', () => setBusy(false), false, () => say('Marked as spam', { undo: () => void undo() }));
  }
  return <>
    <Button type="button" variant="secondary" aria-busy={busy} disabled={busy} onClick={() => setAsking(true)}>Mark as spam</Button>
    <Confirm open={asking} onOpenChange={setAsking} title="Mark this ticket as spam?" action="Mark as spam" onConfirm={() => void mark()}>
      <p>The ticket leaves every list and report. Nobody writes to the sender.</p>
      <p>Later email from {sender} goes to Spam too. An administrator can bring it back in Email triage.</p>
    </Confirm>
  </>;
}
