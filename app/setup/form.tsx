"use client";

import { useEffect, useRef, useState } from "react";
import { PasswordField } from "@/components/house/auth";
import { ActionForm, SubmitButton } from "../forms";

export default function SetupForm() {
  const [code, setCode] = useState("");
  const section = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const url = new URL(location.href);
    const incoming = url.searchParams.get("oobCode");
    if (!incoming) return;
    history.replaceState(null, "", url.pathname);
    queueMicrotask(() => setCode(incoming));
  }, []);
  useEffect(() => {
    section.current?.querySelector<HTMLInputElement>("input:not([type=hidden])")?.focus();
  }, [code]);
  return <div ref={section}>
    {code ? <ActionForm key="claim" operation="setup" layout="account" focusFeedback actions={<>
      <SubmitButton pending="Creating…">Create workspace</SubmitButton>
      <button type="button" data-action="secondary" onClick={() => setCode("")}>Request a new sign-in link</button>
    </>}>
      <input type="hidden" name="code" value={code} />
      <div data-auth-field=""><label htmlFor="setup-business">Business name</label><input id="setup-business" name="business" autoComplete="organization" maxLength={200} required /></div>
      <div data-auth-field=""><label htmlFor="setup-workspace">Workspace ID</label><input id="setup-workspace" name="workspace" placeholder="e.g. cedar-support" minLength={2} maxLength={63} autoCapitalize="none" spellCheck={false} required /></div>
      <div data-auth-field=""><label htmlFor="setup-name">Your name</label><input id="setup-name" name="name" autoComplete="name" maxLength={200} required /></div>
      <div data-auth-field=""><label htmlFor="setup-email">Email address</label><input id="setup-email" name="email" type="email" autoComplete="username" maxLength={254} required /></div>
      <PasswordField id="setup-password" name="password" autoComplete="new-password" minLength={12} maxLength={128} aria-describedby="setup-password-hint"><p data-auth-hint="" id="setup-password-hint">At least 12 characters.</p></PasswordField>
    </ActionForm> : <ActionForm key="request" operation="setup-link" layout="account" focusFeedback actions={<SubmitButton pending="Sending…">Send sign-in link</SubmitButton>}>
      <div data-auth-field=""><label htmlFor="publisher-email">Email address</label><input id="publisher-email" name="email" type="email" autoComplete="username" maxLength={254} required /></div>
    </ActionForm>}
  </div>;
}
