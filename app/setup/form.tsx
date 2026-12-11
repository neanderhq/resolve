"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ActionForm } from "../forms";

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
    {code ? <>
    <ActionForm key="claim" operation="setup" focusFeedback>
      <input type="hidden" name="code" value={code} />
      <div className="account-field">
        <Label htmlFor="setup-business">Business name</Label>
        <Input id="setup-business" name="business" autoComplete="organization" maxLength={200} required />
      </div>
      <div className="account-field">
        <Label htmlFor="setup-workspace">Workspace ID</Label>
        <Input id="setup-workspace" name="workspace" placeholder="e.g. cedar-support" minLength={2} maxLength={63} required />
      </div>
      <div className="account-field">
        <Label htmlFor="setup-name">Your name</Label>
        <Input id="setup-name" name="name" autoComplete="name" maxLength={200} required />
      </div>
      <div className="account-field">
        <Label htmlFor="setup-email">Email address</Label>
        <Input id="setup-email" name="email" type="email" autoComplete="username" maxLength={254} required />
      </div>
      <div className="account-field">
        <Label htmlFor="setup-password">Password</Label>
        <Input id="setup-password" name="password" type="password" autoComplete="new-password" minLength={12} maxLength={128} required />
      </div>
      <Button type="submit">Create workspace</Button>
    </ActionForm>
    <Button type="button" variant="link" onClick={() => setCode("")}>Request a new sign-in link</Button>
    </> : <ActionForm key="request" operation="setup-link" focusFeedback>
      <div className="account-field">
        <Label htmlFor="publisher-email">Email address</Label>
        <Input id="publisher-email" name="email" type="email" autoComplete="username" maxLength={254} required />
      </div>
      <Button type="submit">Send sign-in link</Button>
    </ActionForm>}
  </div>;
}
