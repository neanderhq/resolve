'use client';
import { useRef, useState, type FormEvent } from 'react';

export function TicketComposer({ ticketId, actorId, version, kind, draft, submissionId }: { ticketId: string; actorId: string; version: number; kind: 'reply' | 'note'; draft?: { body: string; version: number }; submissionId: string }) {
  const [body, setBody] = useState(draft?.body || ''), [pending, setPending] = useState(false), [notice, setNotice] = useState('');
  const draftVersion = useRef(draft?.version ?? 0), sendKey = useRef(submissionId), attemptedBody = useRef<string | null>(null);
  const locked = useRef(false);
  async function request(operation: string, input: Record<string, string>) {
    const response = await fetch(`/api/actions/${operation}`, { method: 'POST', body: new URLSearchParams(input) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not save. Your saved draft is retained.');
    return result;
  }
  async function save(send: boolean) {
    if (locked.current) return;
    locked.current = true; setPending(true); setNotice('');
    const input = { ticket_id: ticketId, actor_id: actorId, kind, body };
    try {
      const saved = await request('save-draft', { ...input, draft_version: String(draftVersion.current) });
      draftVersion.current = saved.version;
      setNotice('Draft saved to your account.');
      if (send) {
        if (attemptedBody.current !== null && attemptedBody.current !== body) sendKey.current = crypto.randomUUID();
        attemptedBody.current = body;
        const result = await request(kind, { ...input, version: String(version), submission_id: sendKey.current });
        window.location.assign(result.redirect);
      }
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not reach Resolve. Unsaved edits remain in this tab; retry saving before leaving.'); }
    finally { locked.current = false; setPending(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void save(true); }
  return <form onSubmit={submit} aria-busy={pending}><fieldset disabled={pending}><label>{kind === 'reply' ? 'Public reply' : 'Private note'}<textarea name="body" rows={5} maxLength={20000} required value={body} onChange={event => setBody(event.target.value)} /></label><button className="primary">{kind === 'reply' ? 'Send public reply ↗' : 'Save private note'}</button><button type="button" className="secondary" onClick={() => void save(false)}>{kind === 'reply' ? 'Save public draft' : 'Save private draft'}</button></fieldset><p className="muted">Save draft before leaving. Saved drafts belong only to your account and remain after session expiry. Unsaved offline edits are not stored on this device.</p><p role="status" aria-live="polite">{notice}</p></form>;
}
