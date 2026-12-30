'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AuthFrame, PasswordField } from '@/components/house/auth';
import { TabTitle } from './tab-title';
import { ActionForm, SubmitButton } from './forms';

const missing = 'It works until you have chosen a password. If you already have one, sign in.';
/** Where an invited person chooses a password. The link's secret stays out of every address: it is only ever posted. */
export function Join() {
  const secret = useRef<HTMLInputElement>(null), [company, setCompany] = useState(''), [ended, setEnded] = useState('');
  useEffect(() => {
    const incoming = new URLSearchParams(window.location.hash.slice(1)).get('token'), field = secret.current;
    if (field && incoming) field.value = incoming;
    window.history.replaceState(null, '', '/accept');
    // Reloading loses the link on purpose.
    if (!field?.value) { setEnded(missing); return; }
    let active = true;
    // Without an answer the form stays as it is. Joining checks the link again.
    void fetch('/api/actions/invitation', { method: 'POST', body: new URLSearchParams({ token: field.value }) })
      .then(async reply => { const said = await reply.json(); if (active && reply.ok) { setCompany(said.company ?? ''); setEnded(said.ended ?? ''); } }).catch(() => {});
    return () => { active = false; };
  }, []);
  const over = ended === missing ? 'Open the link in your invitation' : 'This invitation no longer works';
  if (ended) return <AuthFrame title={over} description={ended} footer="Need help? Ask your workspace administrator."
    options={<Link data-action="secondary" href="/login">Sign in</Link>}><TabTitle page={over} /></AuthFrame>;
  return <AuthFrame title={company ? `Join ${company}` : 'Join your team'} description="Choose a password. You are signed in right after." footer={<Link href="/login">Back to sign in</Link>}>
    {company && <TabTitle page={`Join ${company}`} />}
    <ActionForm operation="reset" layout="account" actions={<SubmitButton pending="Joining…">Join</SubmitButton>}>
      <input type="hidden" name="token" ref={secret} /><input type="hidden" name="invitation" value="yes" />
      <PasswordField label="Password" autoComplete="new-password" minLength={12} maxLength={128} aria-describedby="password-requirements">
        <p data-auth-hint="" id="password-requirements">At least 12 characters.</p>
      </PasswordField>
    </ActionForm>
  </AuthFrame>;
}
