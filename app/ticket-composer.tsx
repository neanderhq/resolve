'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Popover } from 'radix-ui';
import { AtSign } from 'lucide-react';
import { PendingLabel } from '@/components/house/motion';
import { Button } from '@/components/ui/button';
import { Notice, Person } from '@/components/ui/display';
import { Field } from '@/components/ui/field';
import { Checkbox, Textarea } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { TabCount } from '@/components/ui/page-tabs';
import { useSettle } from './settle.ts';
import { say } from './toast';
import { AddedFiles, AttachButton, filesFrom, useAddedFiles } from './message-files';
import { recoverComposer, type ComposerInput } from '../lib/composer-recovery.ts';
import { browserComposerLogout, composerPredatesLogout, currentComposerRecovery, discardSignedOutComposerRecovery, readComposerLogouts, watchComposerLogout, type ComposerLogoutNotice } from '../lib/composer-logout.ts';

class RequestError extends Error {}
/** Somebody else wrote or changed something first. Nothing was sent. */
class Overtaken extends RequestError { constructor(readonly what = '') { super('This conversation changed.'); } }
type Draft = { body: string; version: number; base_version: number; mentions: string[] };
type CannedReply = { id: string; title: string; body: string };

type Props = { ticketId: string; actorId: string; browser?: string; logoutGeneration: number; openedAt: number; version: number; kind: 'reply' | 'note'; draft?: Draft; submissionId: string; canned?: CannedReply[]; shared?: CannedReply[]; /** False when the customer has no sign-in and so cannot open files. */ filesReach?: boolean; manageCanned?: boolean; mentionChoices?: { id: string; name: string }[]; recoveryOnly?: boolean };
const lastMessage = () => [...document.querySelectorAll('article.message')].at(-1)?.id ?? '';
/** After a send the composer starts again with the version, draft and send key of the refreshed conversation. */
export function TicketComposer(props: Props) {
  const [round, setRound] = useState(0);
  return <Composer key={round} {...props} again={() => setRound(value => value + 1)} />;
}
function Composer({ ticketId, actorId, browser, logoutGeneration, openedAt, version, kind, draft, submissionId, canned = [], shared = [], filesReach = true, manageCanned = false, mentionChoices = [], recoveryOnly = false, again }: Props & { again: () => void }) {
  const [body, setBody] = useState(draft?.body || ''), [mentions, setMentions] = useState<string[]>(draft?.mentions || []);
  const added = useAddedFiles(), keptFiles = useRef(added.files);
  const [pending, setPending] = useState(false), [notice, setNotice] = useState(''), [ready, setReady] = useState(false), [expired, setExpired] = useState(false);
  const [recoveryState, setRecoveryState] = useState({ mode: 'draft', baseVersion: draft?.base_version ?? version });
  const draftVersion = useRef(draft?.version ?? 0), baseVersion = useRef(draft?.base_version ?? version);
  const submission = useRef<ComposerInput | null>(null), saveAttempt = useRef<ComposerInput | null>(null), sendKey = useRef(submissionId);
  const locked = useRef(false);
  // Ahead of the refresh's own effect, so what runs after a refresh sees the newest draft and conversation.
  const latest = useRef({ draft: draft?.version ?? 0, version });
  useEffect(() => { latest.current = { draft: draft?.version ?? 0, version }; }, [draft?.version, version]);
  // What stopped the last send: a newer message, or another change. `twice` when the person had just said they had read everything.
  const confirmed = useRef(false), warning = useRef<HTMLDivElement>(null), [stopped, setStopped] = useState<{ twice: boolean; message: string; what: string } | null>(null);
  useEffect(() => {
    if (!stopped) return;
    warning.current?.scrollIntoView({ block: 'nearest' });
    if (stopped.message) document.getElementById(stopped.message)?.scrollIntoView({ block: 'nearest' });
  }, [stopped]);
  const redirecting = useRef(false), [, settle] = useSettle();
  const browserAtOpen = useRef(browser);
  const generationAtOpen = useRef(logoutGeneration);
  const openedAtRef = useRef(openedAt);
  const signedOut = useRef(false);
  const [cleared, setCleared] = useState(false);
  const storageKey = `resolve:composer:${actorId}:${ticketId}:${kind}`;
  const restoreFiles = added.restore;
  function persist(currentBody = body, currentMentions = mentions) {
    if (signedOut.current || !browserAtOpen.current) return;
    setRecoveryState({ mode: submission.current ? 'sending' : saveAttempt.current ? 'saving' : 'draft', baseVersion: baseVersion.current });
    try { window.sessionStorage.setItem(storageKey, JSON.stringify({ body: currentBody, mentions: currentMentions, files: added.ready.map(({ id, name, size }) => ({ id, name, size })), baseVersion: baseVersion.current, draftVersion: draftVersion.current, submission: submission.current, saveAttempt: saveAttempt.current, logoutBrowser: browserAtOpen.current, logoutGeneration: generationAtOpen.current, openedAt: openedAtRef.current })); return true; }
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
          setBody(recovered.body); setMentions(recovered.mentions); restoreFiles(recovered.files); baseVersion.current = recovered.baseVersion; draftVersion.current = recovered.draftVersion;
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
  }, [storageKey, ticketId, actorId, kind, restoreFiles]);
  // Files finish on their own time. What is written meanwhile is kept with them.
  useEffect(() => {
    if (keptFiles.current === added.files) return;
    keptFiles.current = added.files;
    if (ready) persist();
  });
  async function request(operation: string, input: Record<string, string>) {
    const response = await fetch(`/api/actions/${operation}`, { method: 'POST', body: new URLSearchParams(input) });
    const result = await response.json();
    if (signedOut.current) throw new RequestError('Signed out.');
    if (!response.ok) {
      if (response.status === 401) setExpired(true);
      if (!recoveryOnly && (result.next || response.status === 409) && (result.next || String(result.error).startsWith('This conversation changed.') || String(result.error).startsWith('Mentioned staff no longer') || String(result.error).startsWith('A file is no longer'))) {
        if (operation === 'save-draft') saveAttempt.current = null;
        else { submission.current = null; sendKey.current = crypto.randomUUID(); }
        persist();
        if (result.next === 'gone') throw new RequestError(`${result.error} Your text is still here, so you can copy it.`);
        if (result.next || String(result.error).startsWith('This conversation changed.')) throw new Overtaken(result.what);
      }
      throw new RequestError(result.error || 'Could not save. Your saved draft is retained.');
    }
    return result;
  }
  async function save(send: boolean) {
    if (locked.current || !ready || signedOut.current) return;
    if (send && added.waiting) { setNotice(added.waiting); return; }
    locked.current = true; setPending(true); setNotice('');
    const files = added.ready.map(file => file.id);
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
        setNotice(files.length ? 'Draft saved to your account. Your files wait in this browser tab for one day.' : 'Draft saved to your account.');
        if (send) submission.current = { ...input, ...(files.length ? { files: JSON.stringify(files) } : {}), submission_id: sendKey.current };
        persist();
      }
      if (send && submission.current) {
        const result = await request(kind, submission.current);
        try { window.sessionStorage.removeItem(storageKey); } catch {}
        redirecting.current = true;
        settle(result.redirect, () => { say(kind === 'reply' ? 'Reply sent' : 'Note saved'); again(); });
      }
    } catch (error) {
      if (error instanceof Overtaken) {
        // Bring in what is new. The text stays, and the note below says what to do.
        const twice = confirmed.current, before = lastMessage();
        redirecting.current = true;
        settle(window.location.pathname + window.location.search, () => { redirecting.current = false; locked.current = false; setPending(false);
          const other = latest.current.draft !== draftVersion.current;
          draftVersion.current = latest.current.draft; persist();
          const newest = lastMessage();
          setStopped({ twice, message: newest === before ? '' : newest, what: error.what });
          setNotice(other ? 'This draft was also saved in another window. Saving or sending now uses the text you see here.' : '');
        });
        return;
      }
      setNotice(error instanceof RequestError ? error.message : submission.current ? 'Send not confirmed. Retry with the original text to recover the result safely. Sign in again if your session expired; recovery stays in this browser tab across reloads.' : 'Could not reach Neander Customer Help Desk. Recovery stays in this browser tab. Retry saving before leaving.'); }
    finally { if (!redirecting.current) { locked.current = false; setPending(false); } }
  }
  // While nothing is written, the conversation on screen is the one to answer.
  const empty = !body && !mentions.length && !added.files.length && recoveryState.mode === 'draft';
  useEffect(() => {
    if (!empty || locked.current || submission.current || saveAttempt.current || baseVersion.current === version) return;
    baseVersion.current = version;
    setRecoveryState({ mode: 'draft', baseVersion: version });
  }, [empty, version]);
  function changeBody(value: string) { setBody(value); persist(value, mentions); }
  function changeMentions(value: string[]) { setMentions(value); persist(body, value); }
  const notified = useRef<HTMLDivElement>(null), notifyButton = useRef<HTMLButtonElement>(null);
  /** The keyboard goes on to the next person, then to the one before, and last to the button that adds people. */
  function leaveOut(id: string, index: number) {
    changeMentions(mentions.filter(other => other !== id));
    requestAnimationFrame(() => { const left = [...notified.current?.querySelectorAll('button') ?? []]; (left[index] ?? left.at(-1) ?? notifyButton.current)?.focus(); });
  }
  function review() {
    if (submission.current || saveAttempt.current) return;
    baseVersion.current = version; sendKey.current = crypto.randomUUID(); persist();
  }
  // Sending again says: I have seen what is new. Anything newer still stops it.
  const stale = !recoveryOnly && recoveryState.mode === 'draft' && recoveryState.baseVersion !== version;
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); confirmed.current = stale; if (stale) review(); void save(true); }
  if (cleared) return null;
  if (recoveryOnly && (!ready || recoveryState.mode !== 'sending')) return null;
  const label = recoveryOnly ? 'Recover previous send result' : stale ? (kind === 'reply' ? 'I have read it, send reply' : 'I have read it, save note') : kind === 'reply' ? 'Send public reply' : 'Save private note';
  const choices = [...shared.map(reply => ({ ...reply, group: 'Team' })), ...canned.map(reply => ({ ...reply, group: 'Only you' }))], sending = recoveryState.mode === 'sending';
  return <form onSubmit={submit} aria-busy={pending} {...(recoveryOnly ? {} : filesFrom(added, ready && !pending && !sending))} className="grid gap-4"><fieldset disabled={pending || !ready} className="contents">
    {recoveryOnly && <Notice tone="warning">Recover an earlier unconfirmed send using its original key. This cannot add a new message to the merged conversation.</Notice>}
    <Field label={kind === 'reply' ? 'Public reply' : 'Private note'}><Textarea id={`composer-${ticketId}-${kind}`} name="body" rows={5} maxLength={20000} required readOnly={recoveryOnly} value={body} onChange={event => changeBody(event.target.value)} /></Field>
    {!recoveryOnly && <div role="group" aria-labelledby={`files-${ticketId}-${kind}`} className="grid min-w-0 grid-cols-1 gap-2">
      <div className="flex flex-wrap items-center gap-x-2">
        <AttachButton added={added} disabled={sending} />
        <span id={`files-${ticketId}-${kind}`} className="text-sm font-medium">{kind === 'reply' ? 'Public (customer-visible)' : 'Staff only'}</span>
      </div>
      <AddedFiles added={added} locked={sending}>{!filesReach && <Notice tone="warning">This customer has no sign-in yet, so they cannot open files. Say in your reply what the file shows, or have an administrator invite them.</Notice>}</AddedFiles>
    </div>}
    {!recoveryOnly && <div className="flex flex-wrap items-center gap-2">
      {(manageCanned || choices.length > 0) && <label className="min-w-0 max-sm:w-full"><span className="sr-only">Insert a saved reply</span><Select className="sm:w-64" disabled={!choices.length} value="" onValueChange={value => { const reply = choices.find(item => item.id === value); if (reply) { const combined = [body, reply.body].filter(Boolean).join('\n\n'); if (combined.length > 20000) setNotice('This reply would exceed 20000 characters. Nothing was inserted; shorten your draft first.'); else changeBody(combined); } }} options={[choices.length ? { value: '', label: 'Choose saved text…' } : { value: '', label: 'No saved replies yet' }, ...choices.map(reply => ({ value: reply.id, label: reply.title, group: reply.group }))]} /></label>}
      {manageCanned && <Button type="button" variant="ghost" aria-controls="personal-canned-replies" aria-label={canned.length ? 'Manage personal saved replies' : 'Create a personal saved reply'} onClick={() => { const manager = document.getElementById('personal-canned-replies'); if (manager instanceof HTMLDetailsElement) { manager.open = true; manager.querySelector<HTMLInputElement>('[data-new-reply] input[name="title"]')?.focus(); } }}>{canned.length ? 'Manage' : 'Create one'}</Button>}
      {mentionChoices.length > 0 && <Popover.Root>
        <Popover.Trigger asChild><Button ref={notifyButton} type="button" variant="ghost"><AtSign aria-hidden="true" />Notify staff{mentions.length > 0 && <TabCount value={mentions.length} />}</Button></Popover.Trigger>
        <Popover.Portal><Popover.Content data-motion="popup" align="start" sideOffset={6} collisionPadding={12} aria-label="Notify staff privately" className="z-40 max-h-(--radix-popover-content-available-height) w-72 origin-(--radix-popover-content-transform-origin) overflow-y-auto rounded-xl border border-edge bg-popover p-1.5 text-popover-foreground shadow-lg outline-none">
          <p className="px-2.5 py-1.5 text-xs text-muted-foreground">They get a private mention, up to 20 people.</p>
          {mentionChoices.map(person => <label key={person.id} className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-sm transition-colors hover:bg-accent max-md:min-h-11"><Checkbox checked={mentions.includes(person.id)} disabled={!mentions.includes(person.id) && mentions.length >= 20} onChange={event => changeMentions(event.target.checked ? [...mentions, person.id] : mentions.filter(id => id !== person.id))} />{person.name}</label>)}
        </Popover.Content></Popover.Portal>
      </Popover.Root>}
    </div>}
    {mentions.length > 0 && <div ref={notified} className="flex min-w-0 flex-wrap items-center gap-1.5"><span className="text-xs text-muted-foreground">Notifies</span>{mentions.map((id, index) => { const name = mentionChoices.find(person => person.id === id)?.name;
      return <Person key={id} id={id} name={name} remove={{ label: name ? `Don’t notify ${name}` : 'Remove the person who is no longer available', run: () => leaveOut(id, index) }} />; })}</div>}
    {mentions.some(id => !mentionChoices.some(person => person.id === id)) && <Notice tone="warning">A recovered mention is no longer available. Review your staff selection before sending. <button type="button" data-text-link="" onClick={() => changeMentions(mentions.filter(id => mentionChoices.some(person => person.id === id)))}>Remove it</button></Notice>}
    {stale && <div ref={warning}><Notice tone="warning" role="alert">{stopped?.what && !stopped.message ? `${stopped.what} Nothing was sent yet.` : !stopped?.twice ? 'This ticket changed while you were writing.' : stopped.message ? 'Another answer just arrived, so nothing was sent yet.' : 'This ticket changed once more, so nothing was sent yet.'} Your text is still here. Read what is new above, then send.</Notice></div>}
    <div className="flex flex-wrap items-center gap-2"><Button aria-busy={pending}><PendingLabel busy={pending} label={label} pending="Saving…" /></Button>{!recoveryOnly && <Button type="button" variant="secondary" aria-label={kind === 'reply' ? 'Save draft of the public reply' : 'Save draft of the private note'} onClick={() => void save(false)}>Save draft</Button>}
      {recoveryState.mode === 'sending' && <Button type="button" variant="secondary" onClick={() => { if (!submission.current) return; const originalMentions = JSON.parse(submission.current.mentions ?? '[]'); setBody(submission.current.body); setMentions(originalMentions); persist(submission.current.body, originalMentions); }}>Restore original unconfirmed send</Button>}</div>
  </fieldset>
    <p role="status" aria-live="polite" className="empty:hidden">{notice}</p>
    {expired && <p><a data-text-link="" href={`/login?return_to=${encodeURIComponent(`/tickets/${ticketId}`)}`}>Sign in again and return to this conversation</a></p>}
    <p className="text-xs text-muted-foreground">Unsent text stays in this browser tab. Save a draft to keep it in your account, and clear the tab before you leave a shared device.{recoveryState.mode === 'draft' && <> <button type="button" data-text-link="" disabled={pending || !ready} onClick={() => { try { window.sessionStorage.removeItem(storageKey); setPending(true); settle(window.location.pathname + window.location.search, again); } catch { setNotice('This tab could not be cleared.'); } }}>Clear this tab and load the saved draft</button></>}</p>
  </form>;
}
