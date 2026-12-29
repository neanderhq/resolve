'use client';
import { useCallback, useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from 'react';
import { CircleAlert, FileText, LoaderCircle, Paperclip, RotateCw, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/display';
import { FilePicker, fileSize } from '@/components/ui/file-picker';
import { fileAccept, fileHint, fileProblem, filesPerMessage, isPicture, kindOf, plainName } from '../lib/file-rules.ts';

export type AddedFile = { id: string; name: string; size: number; state: 'sending' | 'ready' | 'failed'; problem?: string; again?: boolean; url?: string };
const lost = 'The connection was lost.';

/** The files of a message that is being written. Each is sent to the server at once, and joins the message when that is sent. */
export function useAddedFiles() {
  const [files, setFiles] = useState<AddedFile[]>([]), [problem, setProblem] = useState('');
  const bytes = useRef(new Map<string, File>()), line = useRef(Promise.resolve()), now = useRef(files), urls = useRef(new Set<string>());
  const put = useCallback((next: (files: AddedFile[]) => AddedFile[]) => { now.current = next(now.current); setFiles(now.current); }, []);
  useEffect(() => { const made = urls.current; return () => { for (const url of made) URL.revokeObjectURL(url); }; }, []);
  // One after another, so a slow line is not shared by five large files.
  const send = useCallback((id: string) => {
    line.current = line.current.then(async () => {
      const file = bytes.current.get(id);
      if (!file || !now.current.some(item => item.id === id)) return;
      const body = new FormData(); body.set('id', id); body.set('file', file);
      const reply = await fetch('/api/files', { method: 'POST', body }).catch(() => null);
      const failed = reply?.ok ? null : (await reply?.json().catch(() => null))?.error ?? lost;
      if (!failed) bytes.current.delete(id);
      put(list => list.map(item => item.id !== id ? item : failed ? { ...item, state: 'failed', problem: failed, again: !reply || reply.status >= 429 } : { ...item, state: 'ready', problem: undefined }));
      // Taken away while it was on its way.
      if (!failed && !now.current.some(item => item.id === id)) void fetch(`/api/files/${id}`, { method: 'DELETE' }).catch(() => {});
    });
  }, [put]);
  const add = useCallback((picked: File[]) => {
    const named = picked.map(file => {
      // What the clipboard holds has no name of its own.
      const pasted = /^image\.(png|jpe?g)$/i.test(file.name) ? `Picture ${new Date().toLocaleString('sv').replaceAll(':', '.')}.${file.name.split('.').pop()}` : file.name;
      return { file, problem: fileProblem(pasted, file.size), name: plainName(pasted) };
    });
    const good = named.filter(item => !item.problem), room = filesPerMessage - now.current.length;
    const next = good.slice(0, Math.max(0, room)).map(({ file, name }): AddedFile => {
      const id = crypto.randomUUID(), url = isPicture(name) ? URL.createObjectURL(file) : undefined;
      if (url) urls.current.add(url);
      bytes.current.set(id, new File([file], name, { type: kindOf(name) }));
      return { id, name, size: file.size, state: 'sending', url };
    });
    put(list => [...list, ...next]); next.forEach(item => send(item.id));
    setProblem([...named.map(item => item.problem), good.length > room ? 'One message holds up to five files.' : ''].filter(Boolean).join(' '));
  }, [put, send]);
  const remove = useCallback((id: string) => {
    const gone = now.current.find(item => item.id === id);
    bytes.current.delete(id); setProblem(''); put(list => list.filter(item => item.id !== id));
    if (gone?.state === 'ready') void fetch(`/api/files/${id}`, { method: 'DELETE' }).catch(() => {});
  }, [put]);
  const retry = useCallback((id: string) => { put(list => list.map(item => item.id === id ? { ...item, state: 'sending', problem: undefined } : item)); send(id); }, [put, send]);
  const restore = useCallback((list: { id: string; name: string; size: number }[]) => put(() => list.map(item => ({ ...item, state: 'ready' as const }))), [put]);
  const waiting = files.some(file => file.state === 'sending') ? 'Your files are still being added. Wait a moment, then send.' : files.some(file => file.state === 'failed') ? 'One file could not be added. Try it again or remove it, then send.' : '';
  return { files, ready: files.filter(file => file.state === 'ready'), problem, waiting, add, remove, retry, restore };
}
type Added = ReturnType<typeof useAddedFiles>;

/** Pictures and files from the clipboard, or dropped on the text. Copied text that also comes as a picture stays text. */
export function filesFrom(added: Added, enabled: boolean) {
  const take = (event: ClipboardEvent | DragEvent, data: DataTransfer) => {
    if (!data.files.length || data.types.includes('text/plain')) return;
    event.preventDefault(); if (enabled) added.add([...data.files]);
  };
  return { onPaste: (event: ClipboardEvent) => take(event, event.clipboardData), onDrop: (event: DragEvent) => take(event, event.dataTransfer), onDragOver: (event: DragEvent) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); } };
}
export function AttachButton({ added, disabled }: { added: Added; disabled?: boolean }) {
  const field = useRef<HTMLInputElement>(null);
  return <><input ref={field} type="file" multiple hidden accept={fileAccept} aria-label="Files for this message" onChange={event => { const picked = [...event.target.files ?? []]; event.target.value = ''; if (picked.length) added.add(picked); }} />
    <Button type="button" variant="ghost" disabled={disabled || added.files.length >= filesPerMessage} title={fileHint} onClick={() => field.current?.click()}><Paperclip aria-hidden="true" />Attach files</Button></>;
}
export function AddedFiles({ added, locked = false, children }: { added: Added; locked?: boolean; children?: ReactNode }) {
  if (!added.files.length && !added.problem) return null;
  return <div className="grid gap-2">
    {added.files.length > 0 && <ul aria-label="Files for this message" className="grid gap-1.5">{added.files.map(file => <li key={file.id} data-added-file={file.state} className="flex min-h-12 items-center gap-3 rounded-lg border border-edge py-1.5 ps-1.5 pe-1.5">
      <span className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">{file.url ? <img src={file.url} alt="" className="size-full object-cover" /> : <FileText aria-hidden="true" className="size-4 text-muted-foreground" />}</span>
      <span className="min-w-0 flex-1"><span className="block truncate" title={file.name}>{file.name}</span>
        <span role="status" className={`flex items-center gap-1 text-xs ${file.state === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`}>{file.state === 'sending' ? <><LoaderCircle aria-hidden="true" className="size-3 animate-spin" />Adding…</> : file.state === 'failed' ? <><CircleAlert aria-hidden="true" className="size-3 shrink-0" />{file.problem}</> : fileSize(file.size)}</span></span>
      {file.state === 'failed' && file.again && <Button type="button" variant="ghost" size="icon" aria-label={`Try ${file.name} again`} onClick={() => added.retry(file.id)}><RotateCw aria-hidden="true" /></Button>}
      {!locked && <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${file.name}`} onClick={() => added.remove(file.id)}><X aria-hidden="true" /></Button>}</li>)}</ul>}
    {added.problem && <Notice tone="critical" role="alert">{added.problem}</Notice>}
    {added.files.length > 0 && children}
  </div>;
}

/** Files for a form that is sent as a whole. Pasting works anywhere in that form. */
export function FormFiles() {
  const added = useAddedFiles(), gate = useRef<HTMLInputElement>(null), { add } = added;
  useEffect(() => { gate.current?.setCustomValidity(added.waiting); }, [added.waiting]);
  useEffect(() => {
    const form = gate.current?.form;
    const paste = (event: globalThis.ClipboardEvent) => { const data = event.clipboardData; if (!data?.files.length || data.types.includes('text/plain')) return; event.preventDefault(); add([...data.files]); };
    form?.addEventListener('paste', paste);
    return () => form?.removeEventListener('paste', paste);
  }, [add]);
  return <div className="relative grid gap-2">
    {added.ready.length > 0 && <input type="hidden" name="files" value={JSON.stringify(added.ready.map(file => file.id))} />}
    <FilePicker several label="Files (optional)" accept={fileAccept} hint={`${fileHint} Five files at most. You can also paste a picture.`} onAdd={add} />
    <AddedFiles added={added} />
    <input ref={gate} aria-hidden="true" tabIndex={-1} defaultValue="" className="pointer-events-none absolute inset-x-0 bottom-0 h-px opacity-0" />
  </div>;
}
