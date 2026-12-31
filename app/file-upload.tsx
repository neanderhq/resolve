'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

export function FileUpload({ ticket, message, label, id }: { ticket: string; message: string; label: string; id: string }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const router = useRouter();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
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
  return <details className="message-upload" id={`upload-${message}`}><summary><span>Attach a file to this message</span> · <span id={`target-${message}`}>{label}</span></summary><form onSubmit={submit}><input type="hidden" name="ticket" value={ticket} /><input type="hidden" name="message" value={message} /><input type="hidden" name="id" value={id} /><label>Attachment<input type="file" aria-describedby={`target-${message}`} name="file" accept="text/plain,application/pdf,image/jpeg,image/png,.txt,.pdf,.jpg,.jpeg,.png" required /></label><p className="muted">TXT (UTF-8), PDF, JPEG or PNG, up to 256 KiB each. Five files per message; 100 per ticket. Files are not sent as email attachments; recipients sign in to Neander Customer Help Desk.</p><button className="secondary" aria-disabled={busy}>{busy ? 'Uploading…' : 'Upload file'}</button>{error && <p role="alert">{error} Check the file and try again.</p>}</form></details>;
}
