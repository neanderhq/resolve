'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { recoverComposer, type ComposerInput } from '../lib/composer-recovery.ts';
import { browserComposerLogout, composerPredatesLogout, currentComposerRecovery, discardSignedOutComposerRecovery, readComposerLogouts, watchComposerLogout, type ComposerLogoutNotice } from '../lib/composer-logout.ts';

class RequestError extends Error {}
type Draft = { body: string; version: number; base_version: number; mentions: string[] };
type CannedReply = { id: string; title: string; body: string };

export function TicketComposer({ ticketId, actorId, browser, logoutGeneration, openedAt, version, kind, attachmentTarget, draft, submissionId, canned = [], mentionChoices = [], recoveryOnly = false }: { ticketId: string; actorId: string; browser?: string; logoutGeneration: number; openedAt: number; version: number; kind: 'reply' | 'note'; attachmentTarget?: { id: string; label: string } | null; draft?: Draft; submissionId: string; canned?: CannedReply[]; mentionChoices?: { id: string; name: string }[]; recoveryOnly?: boolean }) {
  const [body, setBody] = useState(draft?.body || ''), [mentions, setMentions] = useState<string[]>(draft?.mentions || []);
  const [pending, setPending] = useState(false), [notice, setNotice] = useState(''), [ready, setReady] = useState(false), [expired, setExpired] = useState(false);
  const [recoveryState, setRecoveryState] = useState({ mode: 'draft', baseVersion: draft?.base_version ?? version });
  const draftVersion = useRef(draft?.version ?? 0), baseVersion = useRef(draft?.base_version ?? version);
  const submission = useRef<ComposerInput | null>(null), saveAttempt = useRef<ComposerInput | null>(null), sendKey = useRef(submissionId);
  const locked = useRef(false);
  const redirecting = useRef(false);
  const browserAtOpen = useRef(browser);
  const generationAtOpen = useRef(logoutGeneration);
  const openedAtRef = useRef(openedAt);
  const signedOut = useRef(false);
  const [cleared, setCleared] = useState(false);
  const storageKey = `resolve:composer:${actorId}:${ticketId}:${kind}`;
  function persist(currentBody = body, currentMentions = mentions) {
    if (signedOut.current || !browserAtOpen.current) return;
    setRecoveryState({ mode: submission.current ? 'sending' : saveAttempt.current ? 'saving' : 'draft', baseVersion: baseVersion.current });
    try { window.sessionStorage.setItem(storageKey, JSON.stringify({ body: currentBody, mentions: currentMentions, baseVersion: baseVersion.current, draftVersion: draftVersion.current, submission: submission.current, saveAttempt: saveAttempt.current, logoutBrowser: browserAtOpen.current, logoutGeneration: generationAtOpen.current, openedAt: openedAtRef.current })); return true; }
    catch { setNotice('Device recovery is unavailable. Save a draft to your account before leaving.'); return false; }
  }
  useEffect(() => {
    let active = true;
    let initialized = false;
    let checkNumber = 0;
    function clear() {
      signedOut.current = true;
      submission.current = null;
      saveAttempt.current = null;
      sendKey.current = '';
      setBody('');
      setMentions([]);
      setCleared(true);
    }
    async function check(notice?: ComposerLogoutNotice) {
      if (signedOut.current) return;
      const binding = browserAtOpen.current;
      const number = notice ? checkNumber : ++checkNumber;
      const signedOutAt = notice
        ? (notice.actors.includes(actorId) ? notice.signedOutAt : 0)
        : await browserComposerLogout(actorId);
      if (!active || signedOut.current || number !== checkNumber) return;
      try { discardSignedOutComposerRecovery(storageKey, signedOutAt); }
      catch { /* Storage may be unavailable. */ }
      if (composerPredatesLogout(openedAtRef.current, signedOutAt)) {
        clear();
        return;
      }
      if (!binding) {
        setReady(true);
        return;
      }
      const liveSnapshot = notice?.snapshots.find(item => item.browser === binding);
      if (notice && (!liveSnapshot || liveSnapshot.generations[actorId] === undefined)) return;
      let generation: number;
      try {
        const snapshot = liveSnapshot ?? await readComposerLogouts(binding);
        if (snapshot.browser !== binding || snapshot.generations[actorId] === undefined) throw new Error('Browser binding is unavailable.');
        generation = snapshot.generations[actorId];
      } catch {
        if (active && number === checkNumber && !initialized) {
          try {
            if (sessionStorage.getItem(storageKey) === null) {
              // The ticket page already authorized this new composer. With no
              // recovery to verify, server-backed drafting and sending can proceed.
              initialized = true;
              setReady(true);
              setNotice('');
              return;
            }
          } catch { /* Do not overwrite recovery that cannot be inspected. */ }
          setNotice('Browser recovery could not be verified. Reload to try again.');
        }
        return;
      }
      if (!active || signedOut.current || number !== checkNumber || generation < generationAtOpen.current) return;
      if (generation > generationAtOpen.current) {
        try { currentComposerRecovery(storageKey, binding, generation); } catch { /* Storage is unavailable. */ }
        clear();
        return;
      }
      if (initialized) return;
      initialized = true;
      setNotice('');
      try {
        const recovered = recoverComposer(currentComposerRecovery(storageKey, binding, generation), ticketId, actorId, kind);
        if (recovered) {
          setBody(recovered.body); setMentions(recovered.mentions); baseVersion.current = recovered.baseVersion; draftVersion.current = recovered.draftVersion;
          submission.current = recovered.submission; saveAttempt.current = recovered.saveAttempt;
          setRecoveryState({ mode: recovered.submission ? 'sending' : recovered.saveAttempt ? 'saving' : 'draft', baseVersion: recovered.baseVersion });
          setNotice(recovered.submission ? 'Recovered an unconfirmed send. Retry its original text and mentions to safely recover the result before editing.' : 'Recovered your draft from this browser tab. Review the conversation before sending.');
        }
      } catch { setNotice('Device recovery is unavailable. Account drafts still work.'); }
      setReady(true);
    }
    void check();
    const unwatch = watchComposerLogout(check);
    return () => {
      active = false;
      unwatch();
    };
  }, [storageKey, ticketId, actorId, kind]);
  async function request(operation: string, input: Record<string, string>) {
    const response = await fetch(`/api/actions/${operation}`, { method: 'POST', body: new URLSearchParams(input) });
    const result = await response.json();
    if (signedOut.current) throw new RequestError('Signed out.');
    if (!response.ok) {
      if (response.status === 401) setExpired(true);
      if (!recoveryOnly && response.status === 409 && (String(result.error).startsWith('This conversation changed.') || String(result.error).startsWith('Mentioned staff no longer'))) {
        if (operation === 'save-draft') saveAttempt.current = null;
        else { submission.current = null; sendKey.current = crypto.randomUUID(); }
        persist();
      }
      throw new RequestError(result.error || 'Could not save. Your saved draft is retained.');
    }
    return result;
  }
  async function save(send: boolean) {
    if (locked.current || !ready || signedOut.current) return;
    locked.current = true; setPending(true); setNotice('');
    const input = { ticket_id: ticketId, actor_id: actorId, kind, body, mentions: JSON.stringify([...mentions].sort()), version: String(baseVersion.current) };
    try {
      if (submission.current) {
        if (!send || body !== submission.current.body || input.mentions !== (submission.current.mentions ?? '[]')) {
          setNotice('The previous send is not confirmed. Restore its original text and mentions and retry sending before saving or sending changes. Your edited text remains in this tab.');
          return;
        }
      } else {
        if (saveAttempt.current) {
          const saved = await request('save-draft', saveAttempt.current);
          draftVersion.current = saved.version; saveAttempt.current = null; persist();
        }
        saveAttempt.current = { ...input, draft_version: String(draftVersion.current), draft_save_id: crypto.randomUUID() };
        persist();
        const saved = await request('save-draft', saveAttempt.current);
        draftVersion.current = saved.version; saveAttempt.current = null;
        setNotice('Draft saved to your account.');
        if (send) submission.current = { ...input, submission_id: sendKey.current };
        persist();
      }
      if (send && submission.current) {
        const result = await request(kind, submission.current);
        try { window.sessionStorage.removeItem(storageKey); } catch {}
        window.location.assign(result.redirect);
        redirecting.current = true;
      }
    } catch (error) { setNotice(error instanceof RequestError ? error.message : submission.current ? 'Send not confirmed. Retry with the original text to recover the result safely. Sign in again if your session expired; recovery stays in this browser tab across reloads.' : 'Could not reach Neander Customer Help Desk. Recovery stays in this browser tab. Retry saving before leaving.'); }
    finally { if (!redirecting.current) { locked.current = false; setPending(false); } }
  }
  function changeBody(value: string) { setBody(value); persist(value, mentions); }
  function changeMentions(value: string[]) { setMentions(value); persist(body, value); }
  function review() {
    if (submission.current || saveAttempt.current) return;
    baseVersion.current = version; sendKey.current = crypto.randomUUID(); persist();
    setNotice('Using the conversation version shown on this page. Review all messages and your draft before sending. New concurrent edits still cause a conflict.');
  }
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void save(true); }
  if (cleared) return null;
  if (recoveryOnly && (!ready || recoveryState.mode !== 'sending')) return null;
  return <form onSubmit={submit} aria-busy={pending}><fieldset disabled={pending || !ready}>
    {recoveryOnly && <p className="notice">Recover an earlier unconfirmed send using its original key. This cannot add a new message to the merged conversation.</p>}
    {canned.length > 0 && <label>Insert a personal canned reply<select defaultValue="" onChange={event => { const reply = canned.find(item => item.id === event.target.value); if (reply) { const combined = [body, reply.body].filter(Boolean).join('\n\n'); if (combined.length > 20000) setNotice('This reply would exceed 20000 characters. Nothing was inserted; shorten your draft first.'); else changeBody(combined); } event.target.value = ''; }}><option value="">Choose saved text…</option>{canned.map(reply => <option key={reply.id} value={reply.id}>{reply.title}</option>)}</select></label>}
    <label>{kind === 'reply' ? 'Public reply' : 'Private note'}<textarea name="body" rows={5} maxLength={20000} required readOnly={recoveryOnly} value={body} onChange={event => changeBody(event.target.value)} /></label>
    {attachmentTarget === undefined ? <p className="attachment-cue muted">Attachments are unavailable on closed or merged conversations.</p> : attachmentTarget ? <div className="attachment-cue muted">
      <button type="button" className="text-button" onClick={() => {
        const upload = document.getElementById(`upload-${attachmentTarget.id}`);
        if (upload instanceof HTMLDetailsElement) {
          upload.open = true;
          upload.querySelector<HTMLInputElement>('input[type=file]')?.focus();
          upload.scrollIntoView({ block: 'center' });
        }
      }}>Attach a file to {attachmentTarget.label}</button>
      <p>Files attach to posted messages, not this draft. For another {kind === 'reply' ? 'public message' : 'private note'} you wrote, use “Attach a file” beneath it.</p>
    </div> : <p className="attachment-cue muted">To attach a file, {kind === 'reply' ? 'send a public reply' : 'save a private note'} first. Then choose “Attach a file” beneath it.</p>}
    {mentionChoices.length > 0 && <label>Notify staff privately (up to 20)<select multiple value={mentions} onChange={event => changeMentions(Array.from(event.target.selectedOptions, option => option.value))}>{mentionChoices.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label>}
    {mentions.some(id => !mentionChoices.some(person => person.id === id)) && <p className="notice">A recovered mention is no longer available. Review your staff selection before sending.</p>}
    <button className="primary">{recoveryOnly ? 'Recover previous send result' : kind === 'reply' ? 'Send public reply ↗' : 'Save private note'}</button>{!recoveryOnly && <button type="button" className="secondary" onClick={() => void save(false)}>{kind === 'reply' ? 'Save public draft' : 'Save private draft'}</button>}
    {recoveryState.mode === 'sending' && <button type="button" className="secondary" onClick={() => { if (!submission.current) return; const originalMentions = JSON.parse(submission.current.mentions ?? '[]'); setBody(submission.current.body); setMentions(originalMentions); persist(submission.current.body, originalMentions); }}>Restore original unconfirmed send</button>}
    {recoveryState.mode === 'draft' && recoveryState.baseVersion !== version && <button type="button" className="secondary" onClick={review}>I reviewed the current conversation — use this version</button>}
  </fieldset><p className="muted">Unsent text and original send keys recover in this browser tab across reloads and re-login. Save a draft for durable account storage. Staff notifications never appear in customer replies or email. On shared devices, clear recovery before leaving.</p>
    {recoveryState.mode === 'draft' && <button type="button" className="text-button" disabled={pending || !ready} onClick={() => { try { window.sessionStorage.removeItem(storageKey); window.location.reload(); } catch { setNotice('Device recovery could not be cleared.'); } }}>Clear tab recovery and reload account draft</button>}
    {expired && <p><a href={`/login?return_to=${encodeURIComponent(`/tickets/${ticketId}`)}`}>Sign in again and return to this conversation</a></p>}<p role="status" aria-live="polite">{notice}</p></form>;
}
