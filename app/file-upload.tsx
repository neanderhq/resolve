'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Paperclip } from 'lucide-react';
import { PendingLabel } from '@/components/house/motion';
import { Button } from '@/components/ui/button';
import { Fold, Notice } from '@/components/ui/display';
import { forgetPages } from './held.ts';
import { say } from './toast';
import { FilePicker } from '@/components/ui/file-picker';
import { fileAccept, fileHint, fileProblem, kindOf, plainName } from '../lib/file-rules.ts';

export function FileUpload({ ticket, message, id, audience }: { ticket: string; message: string; id: string; audience: string }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [round, setRound] = useState(0);
  const router = useRouter();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const body = new FormData(event.currentTarget), file = body.get('file') as File, wrong = fileProblem(file.name, file.size);
    if (wrong) return setError(wrong);
    body.set('file', new File([file], plainName(file.name), { type: kindOf(file.name) }));
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/files', { method: 'POST', body });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Upload failed.');
      setRound(value => value + 1); forgetPages(); router.refresh(); say('File added');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not upload the file. Try again: it is never added twice.'); }
    finally { setBusy(false); }
  }
  return <Fold inline className="mt-2 min-w-0" title={<><Paperclip aria-hidden="true" className="size-4 shrink-0" /><span className="flex min-w-0 flex-wrap gap-x-2 text-foreground"><span>Attach a file to this message</span><span>{audience}</span></span></>}><form onSubmit={submit} aria-label={`Upload file · ${audience}`} className="grid max-w-md grid-cols-1 gap-3">
    <input type="hidden" name="ticket" value={ticket} /><input type="hidden" name="message" value={message} /><input type="hidden" name="id" value={id} />
    <FilePicker key={round} label="Attachment" name="file" required accept={fileAccept} hint={`${fileHint} Five files for each message.`} onPick={() => setError('')} />
    {error && <Notice tone="critical" role="alert">{error}</Notice>}
    <Button variant="secondary" className="w-fit" disabled={busy} aria-busy={busy}><PendingLabel busy={busy} label="Upload file" pending="Uploading…" /></Button>
  </form></Fold>;
}
