'use client';
import { useState, useEffect, useRef, type FormEvent, type ReactNode } from 'react';

export function ActionForm({ operation, children, className = '' }: { operation: string; children: ReactNode; className?: string }) {
  const [pending, setPending] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = new URLSearchParams();
    for (const [key, value] of new FormData(event.currentTarget)) input.append(key, String(value));
    if (operation === 'login') {
      const target = new URLSearchParams(window.location.search).get('return_to');
      if (target && /^\/tickets\/[a-f0-9-]{36}$/.test(target)) input.set('return_to', target);
    }
    setPending(true); setError(''); setMessage('');
    try {
      const response = await fetch(`/api/actions/${operation}`, { method: 'POST', body: input });
      const result = await response.json();
      if (!response.ok) setError(result.error || 'Something went wrong. Please try again.');
      else if (result.redirect) window.location.assign(result.redirect);
      else setMessage(result.message);
    } catch { setError('Could not reach Resolve. Check your connection and try again.'); }
    finally { setPending(false); }
  }
  return <form onSubmit={submit} className={className} aria-busy={pending}><fieldset disabled={pending}>{children}</fieldset><div aria-live="polite">{pending && <p className="muted">Saving…</p>}{error && <p className="notice error" role="alert">{error}</p>}{message && <p className="notice success">{message}</p>}</div></form>;
}
export function ResetForm({ invitation = false }: { invitation?: boolean }) {
  const secret = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const incoming = new URLSearchParams(window.location.hash.slice(1)).get('token');
    if (secret.current && incoming) secret.current.value = incoming;
    window.history.replaceState(null, '', invitation ? '/accept' : '/reset');
  }, [invitation]);
  return <ActionForm operation="reset"><input type="hidden" name="token" ref={secret} /><label>New password<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /></label><p className="muted">At least 12 characters. All existing sessions will be signed out.</p><button className="primary">Set new password</button></ActionForm>;
}

export function InviteForm({ userId }: { userId: string }) {
  const [link, setLink] = useState(''), [notice, setNotice] = useState(''), [error, setError] = useState(''), [pending, setPending] = useState(false);

  async function issue() {
    setPending(true); setError(''); setNotice(''); setLink('');
    try {
      const response = await fetch('/api/actions/invite', {
        method: 'POST', body: new URLSearchParams({ user_id: userId }),
      });
      const result = await response.json();
      if (!response.ok) return setError(result.error || 'Could not create the setup link.');
      setLink(new URL(result.invitation, window.location.origin).href);
    } catch { setError('Could not reach Resolve. Try again.'); }
    finally { setPending(false); }
  }

  async function copy() {
    try { await navigator.clipboard.writeText(link); setNotice('Setup link copied. Send it privately to the intended recipient.'); }
    catch { setNotice('Copy the setup link from the field. Send it privately to the intended recipient.'); }
  }

  return <section>
    <p className="muted">For a person without a password, create a one-use link and share it privately with their workspace ID and email address.</p>
    <button type="button" className="secondary" onClick={issue} disabled={pending}>Create setup link</button>
    {link && <>
      <label>Private setup link<input value={link} readOnly type="password" /></label>
      <button type="button" className="secondary" onClick={copy}>Copy setup link</button>
    </>}
    {notice && <p role="status" className="notice success">{notice}</p>}
    {error && <p role="alert" className="notice error">{error}</p>}
  </section>;
}
