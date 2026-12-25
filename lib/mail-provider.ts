import { AppError, email } from './security.ts';

export type ProviderMail = { to: string; subject: string; text: string; html?: string; idempotencyKey: string; signal: AbortSignal; replyTo?: string; from?: string };
export function configuredSender() {
  const configured = process.env.EMAIL_FROM || '';
  return `Neander Customer Help Desk <${email(configured.match(/^[^<>\r\n]*<([^<>\r\n]+)>$/)?.[1] || configured)}>`;
}
export async function sendProviderMail(mail: ProviderMail, request: typeof fetch = fetch): Promise<{ id: string }> {
  if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) throw new AppError('Email provider is not configured.', 503);
  const response = await request('https://api.resend.com/emails', {
    method: 'POST', redirect: 'error', headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': mail.idempotencyKey },
    // Undefined HTML is omitted for older jobs whose idempotency key already fixed the text-only body.
    body: JSON.stringify({ from: mail.from || configuredSender(), to: [mail.to], subject: mail.subject, text: mail.text, ...(mail.replyTo ? { reply_to: mail.replyTo, headers: { 'X-Resolve-Loop': 'outbound', 'Auto-Submitted': 'auto-generated' } } : {}), html: mail.html }), signal: mail.signal,
  });
  if (!response.ok) throw new AppError('Provider acceptance was not confirmed.', 503);
  const result = await response.json();
  if (typeof result.id !== 'string' || !/^[a-zA-Z0-9_-]{1,200}$/.test(result.id)) throw new AppError('Invalid provider acceptance.', 503);
  return { id: result.id };
}
