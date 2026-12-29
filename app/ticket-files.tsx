'use client';
import { createContext, useContext, useEffect, useRef, useState, useCallback, type ReactNode } from 'react';
import { FileText, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FilePicker, fileSize } from '@/components/ui/file-picker';
import { Notice } from '@/components/ui/display';
import { ActionForm } from './forms';

type Chosen = { id: string; file: File };
type Held = { message: string; files: Chosen[] };
const Files = createContext<(held: Held) => void>(() => {});
export const fileTypes = '.txt,.pdf,.jpg,.jpeg,.png';
const allowed = /\.(txt|pdf|jpe?g|png)$/i, limit = 262144, most = 5;

/** The new-ticket form. Its files are sent right after the ticket is there, before its page opens. */
export function TicketForm({ page, className, actions, children }: { page: boolean; className?: string; actions: ReactNode; children: ReactNode }) {
  const held = useRef<Held | null>(null), hold = useCallback((next: Held) => { held.current = next; }, []);
  async function send(address: string) {
    const ticket = address.split('/').pop()!, failed: string[] = [];
    for (const { id, file } of held.current?.files ?? []) {
      const body = new FormData();
      body.set('ticket', ticket); body.set('message', held.current!.message); body.set('id', id); body.set('file', file);
      const reply = await fetch('/api/files', { method: 'POST', body }).catch(() => null);
      if (!reply?.ok) failed.push(`${file.name}: ${(await reply?.json().catch(() => null))?.error ?? 'the connection was lost.'}`);
    }
    return failed.length ? { text: `The ticket is created, but not every file was added. ${failed.join(' ')} Attach it again under your message.`, problem: true } : 'Ticket created';
  }
  return <Files.Provider value={hold}><ActionForm operation="create-ticket" layout={page ? 'page' : 'window'} className={className} actions={actions} after={send}>{children}</ActionForm></Files.Provider>;
}

/** Up to five files for the first message. */
export function TicketFiles() {
  const hold = useContext(Files), [message, setMessage] = useState(''), [files, setFiles] = useState<Chosen[]>([]), [problem, setProblem] = useState('');
  useEffect(() => { hold({ message, files }); }, [hold, message, files]);
  function add(picked: File[]) {
    const wrong = picked.map(file => !allowed.test(file.name) ? `${file.name} is not a TXT, PDF, JPEG or PNG file.` : file.size > limit ? `${file.name} is larger than 256 KB.` : '');
    const good = picked.filter((_, index) => !wrong[index]), room = most - files.length;
    if (!message) setMessage(crypto.randomUUID());
    setFiles([...files, ...good.slice(0, room).map(file => ({ id: crypto.randomUUID(), file }))]);
    setProblem([...wrong, good.length > room ? 'One message holds up to five files.' : ''].filter(Boolean).join(' '));
  }
  return <div className="grid gap-2">
    {files.length > 0 && <input type="hidden" name="message_id" value={message} />}
    <FilePicker several label="Files (optional)" accept={`text/plain,application/pdf,image/jpeg,image/png,${fileTypes}`} hint="TXT, PDF, JPEG or PNG, up to 256 KB each. Five files at most." onAdd={add} />
    {files.length > 0 && <ul aria-label="Chosen files" className="grid gap-1.5">{files.map(({ id, file }) => <li key={id} className="flex items-center gap-3 rounded-lg border border-edge py-1.5 ps-3 pe-1.5">
      <FileText aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /><span className="min-w-0 flex-1 truncate" title={file.name}>{file.name}</span><span className="shrink-0 text-xs text-muted-foreground">{fileSize(file.size)}</span>
      <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${file.name}`} onClick={() => { setFiles(files.filter(item => item.id !== id)); setProblem(''); }}><X aria-hidden="true" /></Button></li>)}</ul>}
    {problem && <Notice tone="critical" role="alert">{problem}</Notice>}
  </div>;
}
