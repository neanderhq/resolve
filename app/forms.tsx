'use client';
import { Copy } from 'lucide-react';
import { useState, useEffect, useId, useRef, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { notifyComposerLogout, storedComposerBrowser } from '../lib/composer-logout.ts';

export function ActionForm({ operation, children, className = '', focusFeedback = false }: { operation: string; children: ReactNode; className?: string; focusFeedback?: boolean }) {
  const [pending, setPending] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  const record = operation === 'create-ticket' ? 'ticket' : operation === 'knowledge-save' ? 'article' : null;
  const locked = useRef(false);
  const [savedPath, setSavedPath] = useState('');
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => { if (focusFeedback && (error || message)) feedback.current?.focus(); }, [focusFeedback, error, message]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current) return;
    const input = new URLSearchParams();
    for (const [key, value] of new FormData(event.currentTarget)) input.append(key, String(value));
    if (operation === 'login') {
      const target = new URLSearchParams(window.location.search).get('return_to');
      if (target && /^\/tickets\/[a-f0-9-]{36}$/.test(target)) input.set('return_to', target);
    }
    if (operation === 'login' || operation === 'logout') {
      const browser = storedComposerBrowser();
      if (browser && !input.has('composer_browser')) input.set('composer_browser', browser);
    }
    locked.current = !!record;
    setPending(true); setError(''); setMessage('');
    let destination: string | null = null;
    try {
      const response = await fetch(`/api/actions/${operation}`, { method: 'POST', body: input });
      const result = await response.json();
      if (!response.ok) setError(result.error || 'Something went wrong. Please try again.');
      else if (record) {
        const path = record === 'ticket' ? /^\/tickets\/[a-f0-9-]{36}$/ : /^\/manage\/knowledge\/[a-f0-9-]{36}$/;
        destination = typeof result.redirect === 'string' && path.test(result.redirect) ? result.redirect : '';
        setSavedPath(destination || (record === 'ticket' ? '/' : '/manage/knowledge'));
      } else if (result.redirect) {
        if (operation === 'logout' && result.signedOutAt) {
          await notifyComposerLogout({ snapshots: result.composerLogouts, actors: result.legacyActors, signedOutAt: result.signedOutAt });
        }
        window.location.assign(result.redirect);
      }
      else setMessage(result.message);
    } catch { setError('Could not reach Neander Customer Help Desk. Check your connection and try again.'); }
    if (destination === null) locked.current = false;
    if (!destination) setPending(false);
    else {
      try { window.location.assign(destination); }
      catch { setPending(false); }
    }
  }
  return <form method="post" onSubmit={submit} className={className} aria-busy={record ? undefined : pending}>
    <fieldset disabled={pending || !!savedPath} aria-busy={record ? pending : undefined}>{children}</fieldset>
    <div ref={feedback} tabIndex={focusFeedback ? -1 : undefined} aria-live="polite">
      {record ? <div role="status">{savedPath ? <p className="notice success">Saved. {pending && 'Loading… '}<a className="underline" href={savedPath}>Continue</a></p> : pending && <p className="muted">Saving…</p>}</div> : pending && <p className="muted">Saving…</p>}
      {error && <p className="notice error" role="alert">{error}</p>}
      {message && <p className="notice success" role={focusFeedback ? "status" : undefined}>{message}</p>}
    </div>
  </form>;
}
export function WorkspaceTitle({ children, afterSetup }: { children: string; afterSetup: boolean }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!afterSetup) return;
    const url = new URL(location.href);
    url.searchParams.delete("setup");
    history.replaceState(null, "", url);
    title.current?.focus();
  }, [afterSetup]);
  return <h1 ref={title} tabIndex={afterSetup ? -1 : undefined}>{children}</h1>;
}
export function ResetForm({ invitation = false }: { invitation?: boolean }) {
  const secret = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const incoming = new URLSearchParams(window.location.hash.slice(1)).get('token');
    if (secret.current && incoming) secret.current.value = incoming;
    window.history.replaceState(null, '', invitation ? '/accept' : '/reset');
  }, [invitation]);
  return <ActionForm operation="reset">
    <input type="hidden" name="token" ref={secret} />
    <div className="account-field">
      <Label htmlFor="reset-password">New password</Label>
      <Input id="reset-password" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} aria-describedby="password-requirements" required />
    </div>
    <p className="muted" id="password-requirements">At least 12 characters. All existing sessions will be signed out.</p>
    <Button type="submit">Set new password</Button>
  </ActionForm>;
}

export function InviteForm({ userId }: { userId: string }) {
  const [link, setLink] = useState(''), [notice, setNotice] = useState(''), [error, setError] = useState(''), [pending, setPending] = useState(false);
  const linkField = useId();

  async function issue() {
    setPending(true); setError(''); setNotice(''); setLink('');
    try {
      const response = await fetch('/api/actions/invite', {
        method: 'POST', body: new URLSearchParams({ user_id: userId }),
      });
      const result = await response.json();
      if (!response.ok) return setError(result.error || 'Could not create the setup link.');
      setLink(new URL(result.invitation, window.location.origin).href);
    } catch { setError('Could not reach Neander Customer Help Desk. Try again.'); }
    finally { setPending(false); }
  }

  async function copy() {
    try { await navigator.clipboard.writeText(link); setNotice('Setup link copied. Send it privately to the intended recipient.'); }
    catch { setNotice('Copy the setup link from the field. Send it privately to the intended recipient.'); }
  }

  return <section className="foundation-account">
    <p className="muted">For a person without a password, create a one-use link and share it privately with their workspace ID and email address.</p>
    <Button type="button" variant="secondary" onClick={issue} disabled={pending}>Create setup link</Button>
    {link && <>
      <div className="account-field">
        <Label htmlFor={linkField}>Private setup link</Label>
        <Input id={linkField} value={link} readOnly type="password" />
      </div>
      <Button type="button" variant="secondary" onClick={copy}><Copy aria-hidden="true" /> Copy setup link</Button>
    </>}
    {notice && <p role="status" className="notice success">{notice}</p>}
    {error && <p role="alert" className="notice error">{error}</p>}
  </section>;
}
