'use client';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/dialog';
import { fileSize } from '@/components/ui/file-picker';
import { isPicture } from '../lib/file-rules.ts';

type SentFile = { id: string; filename: string; size: number };
/** The files of a message: pictures can be seen right there, and everything can be downloaded. */
export function SentFiles({ files }: { files: SentFile[] }) {
  const pictures = files.filter(file => isPicture(file.filename));
  return <div className="grid gap-2">
    {pictures.length > 0 && <div className="flex flex-wrap gap-2">{pictures.map(file => <Modal key={file.id} wide look="link" ariaLabel={`Open ${file.filename}`} title={file.filename} className="max-w-full rounded-lg"
      label={<img src={`/api/files/${file.id}?small`} alt={file.filename} loading="lazy" className="h-40 w-auto max-w-full rounded-lg border border-edge bg-muted object-contain" />}>
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-muted p-4"><img src={`/api/files/${file.id}`} alt={file.filename} className="max-h-[calc(100dvh-12rem)] max-w-full object-contain" /></div>
      <footer className="flex shrink-0 items-center justify-end gap-3 border-t border-edge px-6 py-4"><span className="text-muted-foreground">{fileSize(file.size)}</span><Button variant="secondary" asChild><a href={`/api/files/${file.id}`}><Download aria-hidden="true" />Download</a></Button></footer>
    </Modal>)}</div>}
    <div className="flex flex-wrap gap-2">{files.map(file => <a key={file.id} href={`/api/files/${file.id}`} aria-label={`Download ${file.filename}`} className="inline-flex min-h-8 max-w-full items-center gap-2 rounded-lg border border-edge bg-card px-3 py-1 font-medium transition-colors hover:bg-accent"><Download aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /><span className="truncate">{file.filename}</span><span className="shrink-0 text-xs font-normal text-muted-foreground">{fileSize(file.size)}</span></a>)}</div>
  </div>;
}
