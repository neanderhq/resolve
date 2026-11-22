'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

export function FileUpload({ ticket, message, id }: { ticket: string; message: string; id: string }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const router = useRouter();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/files', { method: 'POST', body: new FormData(form) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Upload failed.');
      form.reset(); router.refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Upload failed. Retry uses the same file submission key.'); }
    finally { setBusy(false); }
  }
  return <details><summary>Attach a text file to this message</summary><form onSubmit={submit}><input type="hidden" name="ticket" value={ticket} /><input type="hidden" name="message" value={message} /><input type="hidden" name="id" value={id} /><label>Text attachment<input type="file" name="file" accept="text/plain,.txt" required /></label><p className="muted">UTF-8 .txt only, up to 256 KiB. Five files per message. Private-note files stay staff-only. Files are not sent as email attachments; recipients sign in to Resolve.</p><button className="secondary" disabled={busy}>{busy ? 'Uploading…' : 'Upload text file'}</button>{error && <p role="alert">{error}</p>}</form></details>;
}
