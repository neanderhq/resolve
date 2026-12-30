'use client';
import { Copy } from 'lucide-react';
import { createContext, useContext, useState, useEffect, useId, useRef, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { AuthMessage, PasswordField } from '@/components/house/auth';
import { PendingLabel } from '@/components/house/motion';
import { SecretInput } from '@/components/house/secret-input';
import { Button, type ButtonProps } from '@/components/ui/button';
import { Confirm, WindowBody, WindowFooter, useWindow } from '@/components/ui/dialog';
import { Notice } from '@/components/ui/display';
import { Field } from '@/components/ui/field';
import { cn } from '../lib/utils.ts';
import { useSettle } from './settle.ts';
import { say } from './toast';
import { storedComposerBrowser } from '../lib/composer-logout.ts';

const Pending = createContext(false);
/** A form's own button. It keeps its width while the form is on its way. */
export function SubmitButton({ children, pending = 'Saving…', ...props }: Omit<ButtonProps, 'children'> & { children: string; pending?: string }) {
  const busy = useContext(Pending), ready = useReady();
  return <Button aria-busy={busy} {...props} disabled={!ready || props.disabled} className={cn(!ready && 'disabled:opacity-100', props.className)}><PendingLabel busy={busy} label={children} pending={pending} /></Button>;
}
const never = () => () => {};
/** False until the page answers clicks. A form sent before that would lose what was typed. */
const useReady = () => useSyncExternalStore(never, () => true, () => false);

/** A form's button for something people cannot simply undo: it checks the fields, asks, and only then sends. */
export function ConfirmSubmit({ label, pending, title, children }: { label: string; pending: string; title: string; children: ReactNode }) {
  const busy = useContext(Pending), ready = useReady(), button = useRef<HTMLButtonElement>(null), [asking, setAsking] = useState(false);
  return <>
    <Button ref={button} type="button" variant="destructive" className="w-fit" disabled={!ready} aria-busy={busy} onClick={() => { if (button.current?.form?.reportValidity()) setAsking(true); }}><PendingLabel busy={busy} label={label} pending={pending} /></Button>
    <Confirm open={asking} onOpenChange={setAsking} title={title} action={label} onConfirm={() => { setAsking(false); button.current?.form?.requestSubmit(); }}>{children}</Confirm>
  </>;
}

/** Somebody else saved first: what is different now, and the way to see it. */
export function OvertakenNotice({ text, next, onShow }: { text: string; next?: string; onShow: () => void }) {
  // A ticket that is out of reach takes the text written on its page with it.
  const [unsent] = useState(() => next === 'gone' && [...document.querySelectorAll('textarea')].some(area => area.value.trim()));
  return <Notice tone="critical" role="alert">{text}{unsent && ' Copy your unsent text before you leave this page.'}{next && <> <button type="button" data-text-link="" className="relative font-medium max-md:before:absolute max-md:before:-inset-3" onClick={onShow}>{next === 'gone' ? 'Back to tickets' : 'Show current ticket'}</button></>}</Notice>;
}

/** `layout` says where the form stands: on a page, in a window with its own footer, or on an account screen. */
export function ActionForm({ operation, children, actions, layout = 'page', className, focusFeedback = false, chooses = false, follow = false, stay = false, told = false, done, onSaved, onRefused }: { operation: string; children?: ReactNode; actions?: ReactNode; layout?: 'page' | 'window' | 'account'; className?: string; focusFeedback?: boolean; /** Holds choices and no text, so its window closes to show a ticket that changed meanwhile. */ chooses?: boolean; /** Go to the answered page even when it is this one without its filters. */ follow?: boolean; /** Stay on this page whatever the answer says. */ stay?: boolean; /** Say the answer in the corner, not in a box beside the button. */ told?: boolean; /** What the corner says once it is saved. */ done?: string; onSaved?: () => void; /** The answer was no, and says why. */ onRefused?: () => void }) {
  const [pending, setPending] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState(''), [next, setNext] = useState<string>(), [kept, setKept] = useState(false);
  const feedback = useRef<HTMLDivElement>(null), form = useRef<HTMLFormElement>(null), surrounding = useWindow();
  // A saved form starts again from what is stored now: new values in an edit form, empty fields in a create form.
  const [round, setRound] = useState(0), [, settle] = useSettle();
  useEffect(() => { if (focusFeedback && (error || message)) feedback.current?.focus(); }, [focusFeedback, error, message]);
  useEffect(() => {
    // The Back button can bring this page back exactly as it was left.
    const returned = (event: PageTransitionEvent) => { if (event.persisted) setPending(false); };
    window.addEventListener('pageshow', returned);
    return () => window.removeEventListener('pageshow', returned);
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = new URLSearchParams();
    for (const [key, value] of new FormData(event.currentTarget)) input.append(key, String(value));
    if (operation === 'login') {
      const target = new URLSearchParams(window.location.search).get('return_to');
      if (target && /^\/tickets\/[a-f0-9-]{36}$/.test(target)) input.set('return_to', target);
    }
    if (operation === 'login') {
      const browser = storedComposerBrowser();
      if (browser && !input.has('composer_browser')) input.set('composer_browser', browser);
    }
    setPending(true); setError(''); setMessage(''); setNext(undefined); setKept(false);
    try {
      const reply = await fetch(`/api/actions/${operation}`, { method: 'POST', body: input });
      const result = await reply.json();
      if (!reply.ok) { setError(result.error || 'Something went wrong. Please try again.'); setNext(result.next); onRefused?.(); }
      else if (result.redirect) {
        // Signing in changes who the whole app is for, so only that loads it again.
        if (layout === 'account') { window.location.assign(result.redirect); return; }
        const told = done ?? (/^(delete|deactivate)/.test(operation) ? 'Done' : 'Saved');
        const button = form.current?.contains(document.activeElement) || document.activeElement === document.body;
        settle(stay ? window.location.pathname + window.location.search : result.redirect, () => {
          setPending(false); setRound(value => value + 1); onSaved?.();
          if (button && layout === 'page') requestAnimationFrame(() => (form.current?.querySelector<HTMLElement>('button:not([type=button], [hidden])') ?? form.current?.querySelector<HTMLElement>('[role=combobox]'))?.focus({ preventScroll: true }));
        }, follow, () => { surrounding?.saved(layout === 'window'); say(told); });
        return; // Stay busy until the new data is here.
      }
      else if (told) say(result.message);
      else setMessage(result.message);
    } catch { setError('Could not reach Neander Customer Help Desk. Check your connection and try again.'); }
    setPending(false);
  }
  function show() {
    setPending(true);
    settle(next === 'gone' ? '/' : window.location.pathname + window.location.search, () => {
      setPending(false); setError(''); setNext(undefined);
      if (chooses) surrounding?.saved(true); else setKept(layout === 'window');
    });
  }
  const account = layout === 'account';
  const response = <div ref={feedback} tabIndex={focusFeedback ? -1 : undefined} aria-live="polite" className="outline-none empty:hidden">
    {pending && <span className="sr-only">Saving…</span>}
    {error && (account ? <AuthMessage>{error}</AuthMessage> : <OvertakenNotice text={error} next={next} onShow={show} />)}
    {kept && <Notice tone="warning" role="status">The ticket behind this window is up to date now. What you entered is still here: save again if you still want it.</Notice>}
    {message && (account ? <AuthMessage kind="notice">{message}</AuthMessage> : <Notice tone="success" role={focusFeedback ? 'status' : undefined}>{message}</Notice>)}
  </div>;
  return <Pending.Provider value={pending}>
    <form ref={form} key={round} method="post" onSubmit={submit} aria-busy={pending} data-auth-form={account ? '' : undefined} className={cn(layout === 'window' && 'flex min-h-0 flex-1 flex-col', layout === 'page' && 'grid gap-4', className)}>
      {account && <noscript><AuthMessage>Turn on JavaScript in your browser to continue.</AuthMessage></noscript>}
      <fieldset disabled={pending} className="contents">
        {layout === 'window' ? <><WindowBody>{children}{response}</WindowBody><WindowFooter>{actions}</WindowFooter></>
          : <>{children}{response}{account ? actions : actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}</>}
      </fieldset>
    </form>
  </Pending.Provider>;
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
export function ResetForm() {
  const secret = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const incoming = new URLSearchParams(window.location.hash.slice(1)).get('token');
    if (secret.current && incoming) secret.current.value = incoming;
    window.history.replaceState(null, '', '/reset');
  }, []);
  return <ActionForm operation="reset" layout="account" actions={<SubmitButton>Set new password</SubmitButton>}>
    <input type="hidden" name="token" ref={secret} />
    <PasswordField label="New password" autoComplete="new-password" minLength={12} maxLength={128} aria-describedby="password-requirements">
      <p data-auth-hint="" id="password-requirements">At least 12 characters. You are signed out everywhere else.</p>
    </PasswordField>
  </ActionForm>;
}

const inviteSaid = {
  link: 'A setup link was created. It has not been used yet.', sent: 'The invitation was sent. It has not been used yet.', waiting: 'The invitation is waiting to be sent.',
  unsure: 'It is not certain that the invitation was sent. Ask them, or send it again.', failed: 'The invitation could not be sent. Check the address, or send a link yourself.', over: 'The invitation is over 7 days old and no longer works.',
};
/** The way in for somebody without a password: by email, or as a link to pass on. A new one ends the one before. */
export function InviteForm({ userId, state, byEmail }: { userId: string; state: keyof typeof inviteSaid | null; byEmail: boolean }) {
  const [link, setLink] = useState(''), [error, setError] = useState(''), [pending, setPending] = useState<'email' | 'link' | null>(null), [, settle] = useSettle();
  const linkField = useId();

  async function issue(by: 'email' | 'link') {
    setPending(by); setError(''); setLink('');
    try {
      const response = await fetch('/api/actions/invite', {
        method: 'POST', body: new URLSearchParams({ user_id: userId, by }),
      });
      const result = await response.json();
      if (!response.ok) { setError(result.error || 'Could not create the invitation.'); setPending(null); return; }
      if (result.invitation) setLink(new URL(result.invitation, window.location.origin).href);
      settle(window.location.pathname + window.location.search, () => { setPending(null); if (by === 'email') say('The invitation is on its way'); });
    } catch { setError('Could not reach Neander Customer Help Desk. Try again.'); setPending(null); }
  }

  async function copy() {
    try { await navigator.clipboard.writeText(link); say('Setup link copied'); }
    catch { say('Copy the link from the field', { problem: true }); }
  }

  return <section aria-label="Invitation" className="grid gap-3 px-6 py-5">
    <h3 className="font-medium">Invitation</h3>
    <p className="text-muted-foreground">{state ? inviteSaid[state] : 'No password yet, so they cannot sign in.'}{state && state !== 'over' && ' A new one replaces it.'}</p>
    {link && <Field label="Private setup link" htmlFor={linkField} hint="Works once, within 7 days. Send it only to this person."><SecretInput id={linkField} value={link} readOnly what="setup link" /></Field>}
    {error && <Notice tone="critical" role="alert">{error}</Notice>}
    <div className="flex flex-wrap gap-2">
      {byEmail && <Button type="button" variant="secondary" onClick={() => void issue('email')} disabled={pending !== null} aria-busy={pending === 'email'}><PendingLabel busy={pending === 'email'} label={state && state !== 'link' ? 'Send again' : 'Email an invitation'} pending="Sending…" /></Button>}
      <Button type="button" variant={byEmail ? 'ghost' : 'secondary'} onClick={() => void issue('link')} disabled={pending !== null} aria-busy={pending === 'link'}><PendingLabel busy={pending === 'link'} label="Create setup link" pending="Creating…" /></Button>
      {link && <Button type="button" variant="secondary" onClick={copy}><Copy aria-hidden="true" /> Copy setup link</Button>}
    </div>
  </section>;
}
