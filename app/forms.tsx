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
export function ResetForm() {
  const secret = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const incoming = new URLSearchParams(window.location.hash.slice(1)).get('token');
    if (secret.current && incoming) secret.current.value = incoming;
    window.history.replaceState(null, '', '/reset');
  }, []);
  return <ActionForm operation="reset"><input type="hidden" name="token" ref={secret} /><label>New password<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required /></label><p className="muted">At least 12 characters. All existing sessions will be signed out.</p><button className="primary">Set new password</button></ActionForm>;
}
